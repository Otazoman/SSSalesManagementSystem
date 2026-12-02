import { WorkflowEngine } from "./engine";
import { notifyApprovalRequestSubmitted } from "./notifier";
import { getSession } from "../platform/auth/get-session";
import { BadRequestError } from "../platform/http/http-error";
import type { AppContext } from "../platform/http/app-context";
import type { AppDb } from "../platform/db/create-db";

/**
 * REQ-018: 入金・支払の消込の承認申請(請求への入金・単体入金・支払の消込で共通)。
 * 呼び出し元は、先に行を「申請中」(approval_status = PENDING)で書き込んでから呼ぶ。申請を作れなかった時は onFailure で行を取り消し、
 * エラー(合う承認フローが無い等)を返す。
 */
export const RECONCILIATION_TARGET_TYPES = {
  paymentReceipt: "sales_payment_receipts",
  cashReceipt: "sales_cash_receipts",
  paymentDisbursement: "purchase_payment_disbursements",
  // REQ-030 手順3b: 単体支払(承認は「支払消込の承認」)
  cashDisbursement: "purchase_cash_disbursements",
  // REQ-030 手順4a: 得意先への返金(承認は「入金の承認」)
  customerRefund: "sales_refunds",
  // REQ-030 手順4b: 仕入先からの返金(承認は「支払消込の承認」)
  supplierRefund: "purchase_refunds",
} as const;

export { RECONCILIATION_COUNTED_STATUSES } from "./reconciliation-statuses";

export async function startReconciliationApproval(
  c: AppContext,
  // REQ-030 手順2: requestType は記録の申請が REGISTER(既定)、承認済みの消込の取消の申請が DELETE
  params: { targetType: string; targetId: string; amount: number; comment: string; requestType?: "REGISTER" | "DELETE" },
  // TSK-017: 呼び出し元が、申請の対象(入金・支払・一時保管の動きなど)の書き込みを記録した recordWritesForBatch。
  // 対象の書き込みと承認の申請の書き込みを、申請を作れた時に1回の batch で書き込む
  // (以前は対象を書いてから申請を作り、作れなければ対象を消していた。申請の処理がエラーを投げると対象が残った)
  workflowTx: { db: AppDb; commit: () => Promise<void> },
): Promise<void> {
  const session = await getSession(c);
  if (!session?.userId) {
    throw new BadRequestError("認証情報が確認できません");
  }
  const result = await WorkflowEngine.startWorkflow(
    workflowTx.db,
    {
      targetType: params.targetType,
      targetId: params.targetId,
      applicantId: session.userId,
      requestType: params.requestType ?? "REGISTER",
      amount: params.amount,
      comment: params.comment,
      applicantDepartmentSurrogateId: null,
    },
    c,
  );
  if (!result.success) throw new BadRequestError(result.message);
  await workflowTx.commit();
  await notifyApprovalRequestSubmitted({
    c,
    requestId: result.requestId!,
    approverEmails: result.approverEmails || [],
    comment: params.comment,
    performedById: session.userId,
  });
}
