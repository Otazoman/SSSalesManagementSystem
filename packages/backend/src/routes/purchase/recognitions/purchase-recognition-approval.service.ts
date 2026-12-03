import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { RESOURCE_KEY } from "./purchase-recognition-constants";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isPurchaseRecognitionWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { getSession } from "../../../platform/auth/get-session";
import { createDb } from "../../../platform/db/create-db";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 仕入の承認申請(承認機能が無効なら直接確定)
export class PurchaseRecognitionApprovalService {
  private repo: PurchaseRecognitionRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseRecognitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async submitForApproval(
    c: AppContext,
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    const recognition = await this.repo.findRecognitionById(id);
    if (!recognition) throw new NotFoundError("対象の仕入が見つかりません");
    if (recognition.status !== "DRAFT") {
      throw new BadRequestError("下書き状態の仕入のみ承認申請できます");
    }

    const employeeNumber = await this.repo.getFallbackOperatorId(c);
    const wfEnabled = await isPurchaseRecognitionWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);

    if (!wfEnabled) {
      await this.repo.updateRecognition(id, {
        status: "APPROVED",
        updatedBy: employeeNumber,
        updatedAt: new Date(),
      });
      c.executionCtx.waitUntil(
        logAuditEvent(c, "APPROVE_PURCHASE_RECOGNITION_DIRECT", RESOURCE_KEY, id, recognition, {
          status: "APPROVED",
        }),
      );
      return { success: true, message: "承認機能が無効のため、仕入を確定しました" };
    }

    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateRecognition(id, {
      status: "PENDING_APPROVAL",
      updatedBy: employeeNumber,
      updatedAt: new Date(),
    });

    const session = await getSession(c);
    const applicantUserId = session?.userId;
    if (!applicantUserId) {
      throw new BadRequestError("認証情報が確認できません");
    }

    const db = createDb(c.env.DB);
    const wfResult = await WorkflowEngine.startWorkflow(
      workflowTx.db,
      {
        targetType: "purchase_recognitions",
        targetId: id,
        applicantId: applicantUserId,
        requestType: "REGISTER",
        amount: recognition.totalAmount || 0,
        comment: `仕入[${id}]の承認申請`,
        applicantDepartmentSurrogateId,
      },
      c,
    );

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `仕入[${id}]の承認申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_PURCHASE_RECOGNITION_FOR_APPROVAL", RESOURCE_KEY, id, recognition, {
        status: "PENDING_APPROVAL",
      }),
    );

    return { success: true, message: "仕入の承認を申請しました" };
  }
}
