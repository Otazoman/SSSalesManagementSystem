// REQ-030 手順5: 受注・発注の取引区分。前受(受注)・前払(発注)の取引は ADVANCE。
// 前受・前払の印(isPrepaid / isPaid)は取引区分が ADVANCE の伝票にだけ新しく付けられる(サーバーでも確かめる)
export type TransactionType = "NORMAL" | "ADVANCE";

export const isAdvanceTransaction = (value: string | null | undefined) => value === "ADVANCE";
