import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { createDb } from "../../../platform/db/create-db";
import { getSession } from "../../../platform/auth/get-session";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isSalesInvoiceWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { SalesInvoiceRepository } from "./sales-invoice.repository";
import { RESOURCE_KEY } from "./sales-invoice-constants";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 売上の承認申請(DRAFT→承認申請中。承認機能OFFなら直接確定)
export class SalesInvoiceApprovalService {
  private repo: SalesInvoiceRepository;
  private scope: RequestScope;

  constructor(repo: SalesInvoiceRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async submitForApproval(
    c: AppContext,
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    const invoice = await this.repo.findInvoiceById(id);
    if (!invoice) throw new NotFoundError("対象の売上が見つかりません");
    if (invoice.status !== "DRAFT") {
      throw new BadRequestError("下書き状態の売上のみ承認申請できます");
    }

    const employeeNumber = await this.repo.getFallbackOperatorId(c);
    const wfEnabled = await isSalesInvoiceWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);

    if (!wfEnabled) {
      await this.repo.updateInvoice(id, {
        status: "APPROVED",
        updatedBy: employeeNumber,
        updatedAt: new Date(),
      });
      c.executionCtx.waitUntil(
        logAuditEvent(c, "APPROVE_SALES_INVOICE_DIRECT", RESOURCE_KEY, id, invoice, {
          status: "APPROVED",
        }),
      );
      return { success: true, message: "承認機能が無効のため、売上を確定しました" };
    }

    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateInvoice(id, {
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
        targetType: "sales_invoices",
        targetId: id,
        applicantId: applicantUserId,
        requestType: "REGISTER",
        amount: invoice.totalAmount || 0,
        comment: `売上[${id}]の承認申請`,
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
      comment: `売上[${id}]の承認申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_SALES_INVOICE_FOR_APPROVAL", RESOURCE_KEY, id, invoice, {
        status: "PENDING_APPROVAL",
      }),
    );

    return { success: true, message: "売上の承認を申請しました" };
  }
}
