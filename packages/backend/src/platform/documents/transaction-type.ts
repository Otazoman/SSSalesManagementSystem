import { BadRequestError } from "../http/http-error";

/**
 * REQ-030 手順5: 受注・発注の取引区分。NORMAL=通常、ADVANCE=前受(受注)・前払(発注)。
 * 前受済・前払済の印は、前受請求・前払の支払の消込の完了で自動で付ける(REQ-030 手順7。platform/documents/advance-settlement.ts)
 */
export const TRANSACTION_TYPES = ["NORMAL", "ADVANCE"] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export function parseCsvTransactionType(raw: string | null | undefined, rowId: string): TransactionType | undefined {
  const value = (raw ?? "").trim().toUpperCase();
  if (!value) return undefined;
  if ((TRANSACTION_TYPES as readonly string[]).includes(value)) return value as TransactionType;
  throw new BadRequestError(`${rowId}: 取引区分(transactionType)は NORMAL か ADVANCE で指定してください`);
}
