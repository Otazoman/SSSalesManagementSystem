import { PurchaseOrderRepository } from "./purchase-order.repository";
import { RESOURCE_KEY } from "./purchase-order-constants";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isPurchaseOrderWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { getSession } from "../../../platform/auth/get-session";
import { createDb } from "../../../platform/db/create-db";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 発注の承認申請(承認機能が無効なら直接確定)
export class PurchaseOrderApprovalService {
  private repo: PurchaseOrderRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseOrderRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // 発注の承認申請提出(DRAFT→PENDING_APPROVAL、承認機能OFFなら直接APPROVED)
  async submitForApproval(c: AppContext, id: string, applicantDepartmentSurrogateId?: string | null) {
    const order = await this.repo.findOrderById(id);
    if (!order) throw new NotFoundError("対象の発注が見つかりません");
    if (order.status !== "DRAFT") {
      throw new BadRequestError("下書き状態の発注のみ承認申請できます");
    }

    const employeeNumber = await this.repo.getFallbackOperatorId(c);
    const wfEnabled = await isPurchaseOrderWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);

    if (!wfEnabled) {
      await this.repo.updateOrder(id, {
        status: "APPROVED",
        updatedBy: employeeNumber,
        updatedAt: new Date(),
      });
      c.executionCtx.waitUntil(
        logAuditEvent(c, "APPROVE_PURCHASE_ORDER_DIRECT", RESOURCE_KEY, id, order, {
          status: "APPROVED",
        }),
      );
      return { success: true, message: "承認機能が無効のため、発注を確定しました" };
    }

    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateOrder(id, {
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
        targetType: "purchase_orders",
        targetId: id,
        applicantId: applicantUserId,
        requestType: "REGISTER",
        amount: order.totalAmount || 0,
        comment: `発注[${id}]の承認申請`,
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
      comment: `発注[${id}]の承認申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_PURCHASE_ORDER_FOR_APPROVAL", RESOURCE_KEY, id, order, {
        status: "PENDING_APPROVAL",
      }),
    );

    return { success: true, message: "発注の承認を申請しました" };
  }
}
