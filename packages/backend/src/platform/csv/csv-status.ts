// マスタの CSV 取込で、ステータスの列を読む共通の処理(TSK-019 段階D2 D1)。
// 値は前後の空白を除き小文字にしてから、許可された値か確かめる。空欄は各マスタの既定値(呼び出し側で決める)。
// 許可されない値は、その行の誤りとして報告する(全件か無しか。BUG-039)。

/**
 * ステータスの列を読む。
 * - 空欄・列なし(raw が null/undefined/空白のみ) → { status: null }(既定値は呼び出し側で決める)
 * - 許可された値 → { status: 値 }(前後の空白を除き小文字にした値)
 * - それ以外 → null(その行の誤り。csvStatusErrorMessage で報告する)
 */
export function readCsvStatus<T extends string>(
  raw: string | null | undefined,
  allowed: readonly T[],
): { status: T | null } | null {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "") return { status: null };
  return (allowed as readonly string[]).includes(value) ? { status: value as T } : null;
}

/**
 * ステータスの誤りの BadRequestError のコード。try で全体を包んで別の文言に書き換える取込(item-structures)が、
 * この行の誤りの文言をそのまま返すために使う
 */
export const CSV_STATUS_ERROR_CODE = "CSV_STATUS_INVALID";

/** 行番号(ファイル上の行。ヘッダー行は1行目)付きのステータスの誤りの文言 */
export function csvStatusErrorMessage(rowNo: number, allowed: readonly string[]): string {
  return `${rowNo}行目: ステータスは ${allowed.join("・")} のいずれかを指定してください`;
}
