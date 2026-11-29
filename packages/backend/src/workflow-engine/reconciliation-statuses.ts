/**
 * REQ-030 手順2: 消込額に数える承認の状態。取消申請中(PENDING_DELETION)の消込は、取消が承認されるまで消込額に数える
 * (承認済みの消込を取り消す申請中の状態。差戻し・取下げで承認済みに戻る)。仕訳の候補には数えない(承認済みだけ)
 */
export const RECONCILIATION_COUNTED_STATUSES = ["APPROVED", "PENDING_DELETION"] as const;
