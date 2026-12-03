import { PurchaseRequisitionRepository } from "./purchase-requisition.repository";
import { RESOURCE_KEY } from "./purchase-requisition-constants";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isPurchaseRequisitionWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { getSession } from "../../../platform/auth/get-session";
import { createDb } from "../../../platform/db/create-db";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { assertPurchaseRequisitionDeletable } from "../../../platform/documents/deletion-guards";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 購買申請の削除と削除申請(下書きは直接削除、承認済みは削除申請)
export class PurchaseRequisitionDeleteService {
  private repo: PurchaseRequisitionRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseRequisitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // 購買申請の削除(直接削除。下書き(DRAFT)のみ許可。それ以外はrequestRequisitionDeletion経由の削除申請が必要)
  async deleteRequisition(c: AppContext, id: string) {
    const oldSnapshot = await this.repo.findRequisitionById(id);
    if (oldSnapshot && oldSnapshot.status !== "DRAFT") {
      throw new BadRequestError("下書き以外の購買申請を削除するには削除申請が必要です");
    }
    return this.performRequisitionDeletion(c, id, oldSnapshot);
  }

  // 購買申請の物理削除本体(R2添付削除込み)。ステータスによるガードは行わない。
  // deleteRequisition(直接削除)・requestRequisitionDeletion(承認不要時)・
  // purchase-requisitions.adapter.ts(DELETE承認確定時)から呼ばれる
  async performRequisitionDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    // TSK-018: 後の伝票とつながっている・仕訳を作った伝票は、理由付きの 400 で止める(物理削除の前に必ず確かめる)
    await assertPurchaseRequisitionDeletable(c.env, id);
    const oldSnapshot = knownSnapshot ?? (await this.repo.findRequisitionById(id));
    const associatedAttachments = await this.repo.findRequisitionAttachments(id);

    for (const att of associatedAttachments) {
      if (att.attachmentR2Path) {
        try {
          await c.env.PURCHASE_REQUISITIONS_BUCKET.delete(att.attachmentR2Path);
        } catch (r2Err) {
          console.error("R2 delete error during purchase requisition removal:", r2Err);
        }
      }
    }

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.deleteRequisitionItems(id);
    await tx.repo.deleteRequisitionAttachments(id);
    await tx.repo.deleteRequisition(id);
    await tx.commit();
    // 差戻しで下書きに戻った伝票の場合、残っている差戻しの申請を閉じる(BUG-015)。
    // 直接削除・削除申請(下書きは直接削除)・承認不要時・削除の承認確定の、どの経路で消しても閉じる
    await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(createDb(c.env.DB), "purchase_requisitions", id);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "DELETE_PURCHASE_REQUISITION", RESOURCE_KEY, id, oldSnapshot, null),
    );

    return {
      success: true,
      message: "購買申請データおよび紐づくR2添付ファイルを完全に削除しました",
    };
  }

  // 購買申請の削除申請(DRAFTかつ未申請なら承認不要で直接削除、APPROVEDなら削除承認申請)
  async requestRequisitionDeletion(c: AppContext, id: string) {
    const requisition = await this.repo.findRequisitionById(id);
    if (!requisition) throw new NotFoundError("対象の購買申請が見つかりません");

    if (requisition.status === "DRAFT") {
      return this.performRequisitionDeletion(c, id, requisition);
    }

    const employeeNumber = await this.repo.getFallbackOperatorId(c);
    const wfEnabled = await isPurchaseRequisitionWorkflowGloballyEnabled(
      c.env.COMPANY_SETTINGS,
    );

    if (!wfEnabled) {
      return this.performRequisitionDeletion(c, id, requisition);
    }

    if (requisition.status !== "APPROVED") {
      throw new BadRequestError(
        "承認処理中の購買申請は削除申請できません。処理完了後に再度お試しください。",
      );
    }

    // TSK-018: 削除できない伝票は、削除の申請を作る前に止める
    await assertPurchaseRequisitionDeletable(c.env, id);
    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateRequisition(id, {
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
    const wfResult = await WorkflowEngine.startWorkflow(workflowTx.db, {
      targetType: "purchase_requisitions",
      targetId: id,
      applicantId: applicantUserId,
      requestType: "DELETE",
      amount: requisition.totalAmount || 0,
      comment: `購買申請[${id}]の削除申請`,
      matchPayload: { requestType: requisition.requestType },
    }, c);

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `購買申請[${id}]の削除申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_PURCHASE_REQUISITION_DELETION", RESOURCE_KEY, id, requisition, {
        status: "PENDING_DELETION",
      }),
    );

    return { success: true, message: "購買申請の削除を申請しました" };
  }
}
