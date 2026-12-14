import { WorkflowTasksApprovalService } from "../routes/workflow/workflow-tasks/workflow-tasks-approval.service";
import type { RequestScope } from "../platform/http/request-scope";
import { notifyApprovalRequestSubmitted } from "./notifier";
import type { WorkflowEngine } from "./engine";

/**
 * autoApprove: false は、1回のリクエストで何件も申請する処理(CSV の取込・一括出荷)で使う。1件ずつ承認まで行うと
 * D1 の1リクエスト50回の上限を超えるため、承認待ちのままにして承認の画面で承認してもらう。
 */
export interface ApprovalSubmissionOptions {
  autoApprove?: boolean;
}

/**
 * BUG-157: 承認の申請を書き込んだ後(commit の後)に、全ての申請で呼ぶ仕上げの処理。
 * - 承認が1段だけで申請者自身がその承認者の時: 通常の最終承認と同じ処理で承認し、対象(伝票・マスタ)へ反映する。
 *   反映できない時(在庫不足など)は申請を承認待ちのまま残し、承認者へ通知する(承認の画面から理由を確かめて対応できる)
 * - それ以外: 第1承認者へ通知する
 */
export async function finishApprovalSubmission(options: ApprovalSubmissionOptions & {
  scope: RequestScope;
  wfResult: Awaited<ReturnType<typeof WorkflowEngine.startWorkflow>>;
  comment?: string | null;
  performedById: string;
}): Promise<void> {
  const { scope, wfResult, comment, performedById, autoApprove = true } = options;
  const requestId = wfResult.requestId!;

  if (autoApprove && wfResult.autoApprovalLogId) {
    try {
      await new WorkflowTasksApprovalService(scope).approveTask(
        scope.db,
        { logId: wfResult.autoApprovalLogId, requestId, userId: performedById, comment: "申請に伴う自動通過" },
        { isAutoApproval: true },
      );
      return;
    } catch (err) {
      console.error(`申請[${requestId}]を自動で承認できなかったため、承認待ちのまま残します:`, err);
    }
  }

  await notifyApprovalRequestSubmitted({
    scope,
    requestId,
    approverEmails: wfResult.approverEmails || [],
    comment,
    performedById,
  });
}
