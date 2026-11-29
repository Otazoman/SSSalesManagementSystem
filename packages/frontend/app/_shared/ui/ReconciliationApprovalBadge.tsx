import { StatusBadge } from "./StatusBadge";

// REQ-018: 入金・支払の消込の承認の状態。承認済み(承認機能が OFF の時も)は何も出さない
// REQ-030 手順2: PENDING_DELETION は承認済みの消込の取消を申請中(取消が承認されるまで消込額に数える)
export type ReconciliationApprovalStatus = "PENDING" | "APPROVED" | "REMANDED" | "PENDING_DELETION";

export function ReconciliationApprovalBadge({ status }: { status?: string | null }) {
  if (status === "PENDING") return <StatusBadge label="🟡 承認待ち" tone="amber" />;
  if (status === "REMANDED") return <StatusBadge label="差戻し(消込に入れない)" tone="red" />;
  if (status === "PENDING_DELETION") return <StatusBadge label="🟠 取消申請中" tone="amber" />;
  return null;
}

/** 承認待ちの金額の合計(消込額とは別に「承認待ち ¥…」として出す) */
// REQ-030 手順4a: 不足を消込に含めた差額(adjustmentAmount)も、承認待ちの額に数える
export function pendingApprovalAmount(
  rows: Array<{ amount: number; adjustmentAmount?: number | null; approvalStatus?: string | null }>,
): number {
  return rows.filter((r) => r.approvalStatus === "PENDING").reduce((sum, r) => sum + r.amount + (r.adjustmentAmount ?? 0), 0);
}
