import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { deleteFromPair } from "../../../platform/r2/bucket-with-fallback";
import { createDb } from "../../../platform/db/create-db";
import { getSession } from "../../../platform/auth/get-session";
import { assertSalesInvoiceDeletable } from "../../../platform/documents/deletion-guards";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isSalesInvoiceWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { SalesInvoiceRepository } from "./sales-invoice.repository";
import { RESOURCE_KEY } from "./sales-invoice-constants";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 売上の削除(直接削除・削除申請)。下書きは直接削除、承認済みは削除承認の申請を作る
export class SalesInvoiceDeleteService {
  private repo: SalesInvoiceRepository;
  private scope: RequestScope;

  constructor(repo: SalesInvoiceRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async deleteInvoice(c: AppContext, id: string) {
    const oldSnapshot = await this.repo.findInvoiceById(id);
    if (oldSnapshot && oldSnapshot.status !== "DRAFT") {
      throw new BadRequestError("下書き以外の売上を削除するには削除申請が必要です");
    }
    return this.performInvoiceDeletion(c, id, oldSnapshot);
  }

  async performInvoiceDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    // TSK-018: 後の伝票とつながっている・仕訳を作った伝票は、理由付きの 400 で止める(物理削除の前に必ず確かめる)
    await assertSalesInvoiceDeletable(c.env, id);
    const oldSnapshot = knownSnapshot ?? (await this.repo.findInvoiceById(id));
    const associatedAttachments = await this.repo.findInvoiceAttachments(id);

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.deleteInvoiceItems(id);
    await tx.repo.deleteInvoiceAttachments(id);
    await tx.repo.deleteInvoice(id);
    await tx.commit();

    for (const att of associatedAttachments) {
      if (att.storageType === "R2" && att.attachmentR2Path) {
        try {
          await deleteFromPair({ primary: c.env.SALES_INVOICES_BUCKET, legacy: c.env.QUATES_BUCKET }, att.attachmentR2Path);
        } catch (r2Err) {
          console.error("R2 delete error during sales invoice removal:", r2Err);
        }
      }
    }
    // 差戻しで下書きに戻った伝票の場合、残っている差戻しの申請を閉じる(BUG-015)。
    // 直接削除・削除申請(下書きは直接削除)・承認不要時・削除の承認確定の、どの経路で消しても閉じる
    await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(createDb(c.env.DB), "sales_invoices", id);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "DELETE_SALES_INVOICE", RESOURCE_KEY, id, oldSnapshot, null),
    );

    return {
      success: true,
      message: "売上データおよび紐づくR2添付ファイルを完全に削除しました",
    };
  }

  async requestInvoiceDeletion(c: AppContext, id: string) {
    const invoice = await this.repo.findInvoiceById(id);
    if (!invoice) throw new NotFoundError("対象の売上が見つかりません");

    if (invoice.status === "DRAFT") {
      return this.performInvoiceDeletion(c, id, invoice);
    }

    const employeeNumber = await this.repo.getFallbackOperatorId(c);
    const wfEnabled = await isSalesInvoiceWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);

    if (!wfEnabled) {
      return this.performInvoiceDeletion(c, id, invoice);
    }

    if (invoice.status !== "APPROVED") {
      throw new BadRequestError(
        "承認処理中の売上は削除申請できません。処理完了後に再度お試しください。",
      );
    }

    // TSK-018: 削除できない伝票は、削除の申請を作る前に止める
    await assertSalesInvoiceDeletable(c.env, id);
    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateInvoice(id, {
      status: "PENDING_DELETION",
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
        requestType: "DELETE",
        amount: invoice.totalAmount || 0,
        comment: `売上[${id}]の削除申請`,
      },
      c,
    );

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `売上[${id}]の削除申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_SALES_INVOICE_DELETION", RESOURCE_KEY, id, invoice, {
        status: "PENDING_DELETION",
      }),
    );

    return { success: true, message: "売上の削除を申請しました" };
  }
}
