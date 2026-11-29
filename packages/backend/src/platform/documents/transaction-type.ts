import { BadRequestError } from "../http/http-error";

/**
 * REQ-030 手順5: 受注・発注の取引区分。NORMAL=通常、ADVANCE=前受(受注)・前払(発注)。
 * 「前受: 入金完了済み」「前払: 支払完了済み」の印は、手順7で消込の完了から自動で付けるようになるまで、前受・前払の取引だけで付けられる。
 * 以前から付いている印(取引区分の無い時代のデータ)はそのまま残す(新しく付けることだけを断る)
 */
export const TRANSACTION_TYPES = ["NORMAL", "ADVANCE"] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export function assertAdvanceMarkAllowed(params: {
  transactionType: string;
  marked: boolean;
  wasMarked: boolean;
  label: "前受" | "前払";
}) {
  if (params.transactionType === "NORMAL" && params.marked && !params.wasMarked) {
    throw new BadRequestError(
      `取引区分が「通常」の${params.label === "前受" ? "受注" : "発注"}には「${params.label}」の印を付けられません(取引区分を「${params.label}」にしてください)`,
    );
  }
}

// CSV の取引区分の値(空欄は undefined = 新規は通常・既存は今のまま)。それ以外の値は 400
export function parseCsvTransactionType(raw: string | null | undefined, rowId: string): TransactionType | undefined {
  const value = (raw ?? "").trim().toUpperCase();
  if (!value) return undefined;
  if ((TRANSACTION_TYPES as readonly string[]).includes(value)) return value as TransactionType;
  throw new BadRequestError(`${rowId}: 取引区分(transactionType)は NORMAL か ADVANCE で指定してください`);
}
