import { csvDateErrorMessage, normalizeCsvDate } from "./csv-date";

// 伝票の日付の列で受け付ける ISO 8601 の日時(例: 2026-12-02T16:00:00Z)。以前の取込(new Date(raw))が扱えていた形
// 日時は、そのまま時刻(instant)として保存する。日本時間の日付への変換は書き出し側(formatJstDate)が行う(TSK-019 19-33)。
// 日付の部分は YYYY-MM-DD と同じく存在する日付か確かめる
const ISO_DATETIME = /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** 伝票の日付の列の誤りの文言(YYYY-MM-DD・YYYY/M/D・ISO 8601 の日時を受け付ける)。誤りが無ければ null */
export function csvHeaderDateErrorMessage(value: string | null, columnName: string): string | null {
  const trimmed = (value ?? "").trim();
  const datetime = trimmed.match(ISO_DATETIME);
  if (!datetime) return csvDateErrorMessage(value, columnName);
  // 日付の部分が存在しない日付なら、入力された値の全体を示す(日付の形式は上の正規表現で確かめ済み)
  if (csvDateErrorMessage(datetime[1], columnName)) return `${columnName}の日付「${value}」は存在しない日付です`;
  return Number.isNaN(new Date(trimmed).getTime())
    ? `${columnName}の日付「${value}」を読み取れません(YYYY-MM-DD形式で入力してください)`
    : null;
}

// 伝票の CSV 取込で、ヘッダーの状態・伝票種別・日付の列を確かめる共通の処理。
// 誤りは行番号(ファイル上の行。ヘッダーは1行目)付きの文言にして、書き込む前に全行分まとめて返す(1件でも誤りがあれば何も書かない)。
// 値は前後の空白を除き大文字にしてから、許可された値か確かめる。空欄は各伝票の既定値(呼び出し側で決める)。

/**
 * 伝票の状態の許可値(見積・受注・売上・発注・購買申請・仕入)。画面の状態の選択肢(下書き・確定)と同じ。
 * 承認機能が有効な間は、CSV の状態によらず取込で DRAFT になる
 */
export const CSV_DOCUMENT_STATUSES = ["DRAFT", "APPROVED"] as const;

/**
 * 請求・支払の状態の許可値。承認の流れの DRAFT・APPROVED に加えて、発行後の ISSUED(サンプルの取込もこの値を使う)。
 * PENDING_APPROVAL は承認の申請中の状態なので、CSV では指定させない
 */
export const CSV_BILLING_PAYMENT_STATUSES = ["DRAFT", "APPROVED", "ISSUED"] as const;

/** 伝票の区分・状態の列を読む。空欄は { value: null }(既定値は呼び出し側で決める)、許可されない値は null */
export function readCsvDocumentCode<T extends string>(
  raw: string | null | undefined,
  allowed: readonly T[],
): { value: T | null } | null {
  const value = (raw ?? "").trim().toUpperCase();
  if (value === "") return { value: null };
  return (allowed as readonly string[]).includes(value) ? { value: value as T } : null;
}

/** 日付の列を Date にする(空欄は null)。日時は以前どおり new Date(raw) の時刻、日付は UTC 0時。誤りの確認は csvDocumentHeaderErrors で済ませてから呼ぶ */
export function readCsvDocumentDate(raw: string | null, columnName: string): Date | null {
  const trimmed = (raw ?? "").trim();
  if (ISO_DATETIME.test(trimmed)) return new Date(trimmed);
  const iso = normalizeCsvDate(raw, columnName);
  return iso === null ? null : new Date(iso);
}

/** 1行分の確認項目。status は状態の許可値(省略時は CSV_DOCUMENT_STATUSES)、documentType は伝票種別の許可値 */
export interface CsvDocumentHeaderCheck {
  rowNo: number;
  status: string | null;
  allowedStatuses?: readonly string[];
  documentType?: { raw: string | null; allowed: readonly string[] };
  dates: readonly { columnName: string; raw: string | null }[];
}

/** 1行分の状態・伝票種別・日付の誤りを、行番号つきの文言にして返す。誤りが無ければ空配列 */
export function csvDocumentHeaderErrors(check: CsvDocumentHeaderCheck): string[] {
  const errors: string[] = [];
  const allowedStatuses = check.allowedStatuses ?? CSV_DOCUMENT_STATUSES;
  if (readCsvDocumentCode(check.status, allowedStatuses) === null) {
    errors.push(`${check.rowNo}行目: 状態は ${allowedStatuses.join("・")} のいずれかを指定してください`);
  }
  if (check.documentType && readCsvDocumentCode(check.documentType.raw, check.documentType.allowed) === null) {
    errors.push(`${check.rowNo}行目: 伝票種別は ${check.documentType.allowed.join("・")} のいずれかを指定してください`);
  }
  for (const date of check.dates) {
    const message = csvHeaderDateErrorMessage(date.raw, date.columnName);
    if (message) errors.push(`${check.rowNo}行目: ${message}`);
  }
  return errors;
}
