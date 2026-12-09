/**
 * 業務エラー(利用者に理由を伝えるエラー)の統一表現。
 * 投げると、ルーターの respondError(error-handler.ts)が、そのステータスと`{ success: false, message }`で返す
 * (BUG-041。ルールは docs/architecture/backend.md の「4-1. エラー処理のルール」)。
 */
export class HttpError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

export class BadRequestError extends HttpError {
  constructor(message: string, code?: string) {
    super(400, message, code);
    this.name = "BadRequestError";
  }
}

export class NotFoundError extends HttpError {
  constructor(message: string, code?: string) {
    super(404, message, code);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends HttpError {
  constructor(message: string, code?: string) {
    super(409, message, code);
    this.name = "ConflictError";
  }
}

export class ForbiddenError extends HttpError {
  constructor(message: string, code?: string) {
    super(403, message, code);
    this.name = "ForbiddenError";
  }
}

export function isHttpError(err: unknown): err is HttpError {
  return err instanceof HttpError;
}

/**
 * SQLite/D1のFOREIGN KEY制約違反かどうかを判定する。
 * 既存実装では accounts.service.ts / units.service.ts / partners/index.ts / partner-contacts/index.ts /
 * roles.service.ts 等、少なくとも6箇所でそれぞれ微妙に異なる部分文字列(CONSTRAINT/foreign/FOREIGN_KEY、
 * 大小文字混在)による判定が個別実装されている。判定条件をここに集約する。
 *
 * Drizzleの`DrizzleQueryError`はメッセージを "Failed query: ..." に差し替え、実際のドライバの
 * エラー内容(例: "FOREIGN KEY constraint failed")は `.cause` 側に格納する。そのため message だけでなく
 * `.cause` チェーンも辿って判定する(最大5階層。循環参照時の無限ループ防止のため上限を設ける)。
 *
 * BUG-133 の追補: 主キーの重複(同じ番号の同時の保存)は外部キー違反ではないため false を返す。
 * 呼び出し側の「外部キー違反なら固有の 400 文言」に入れず、respondError まで流して 409 にする。
 */
export function isForeignKeyConstraintError(err: unknown): boolean {
  if (findDuplicatePrimaryKey(err) !== null) return false;
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current; depth++) {
    const raw = current instanceof Error ? current.message : String(current);
    const lower = raw.toLowerCase();
    if (
      lower.includes("constraint") ||
      lower.includes("foreign key") ||
      lower.includes("foreign_key")
    ) {
      return true;
    }
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

/**
 * BUG-133: 番号(伝票・マスタのID)は「空きを確かめてから登録」の順で採番するため、2件が同時に保存されると
 * 同じ番号を取り合い、後の登録が主キーの UNIQUE 制約で失敗する。その失敗かどうかを判定し、
 * 失敗したテーブル名と主キーの列名を返す(該当しなければ null)。isForeignKeyConstraintError と同じく .cause を辿る(最大5階層)。
 *
 * 主キーは tables によって id とは限らない(例: products は item_id、他は code など)ため、列名は限定しない。
 * D1 の実際のエラー文(テストで確認済み):
 *   "D1_ERROR: UNIQUE constraint failed: users.id: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_PRIMARYKEY)"
 * - 拡張コード(SQLITE_CONSTRAINT_PRIMARYKEY)で主キーの違反と確かめる。主キーが1列の時だけ一致させる
 *   (複合の主キー "t.a, t.b" は一致させない)
 * - email などの通常の UNIQUE 索引(SQLITE_CONSTRAINT_UNIQUE)、複合の一意キー、FK 違反は対象外
 *
 * Drizzle の "Failed query: ..." のメッセージには値(params)が含まれるため、ログには返すテーブル名と列名だけを使う。
 */
const DUPLICATE_PRIMARY_KEY_PATTERN =
  /UNIQUE constraint failed: (\w+)\.(\w+): SQLITE_CONSTRAINT \(extended: SQLITE_CONSTRAINT_PRIMARYKEY\)/;

export function findDuplicatePrimaryKey(err: unknown): { table: string; column: string } | null {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current; depth++) {
    const raw = current instanceof Error ? current.message : String(current);
    const matched = DUPLICATE_PRIMARY_KEY_PATTERN.exec(raw);
    if (matched) return { table: matched[1], column: matched[2] };
    current = current instanceof Error ? current.cause : undefined;
  }
  return null;
}
