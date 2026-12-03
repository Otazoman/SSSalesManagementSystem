import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { RESOURCE_KEY } from "./purchase-recognition-constants";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isPurchaseRecognitionWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { getSession } from "../../../platform/auth/get-session";
import { createDb } from "../../../platform/db/create-db";
import { deleteFromPair } from "../../../platform/r2/bucket-with-fallback";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { assertPurchaseRecognitionDeletable } from "../../../platform/documents/deletion-guards";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 仕入の削除と削除申請(下書きは直接削除、承認済みは削除申請)
export class PurchaseRecognitionDeleteService {
  private repo: PurchaseRecognitionRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseRecognitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async deleteRecognition(c: AppContext, id: string) {
    const oldSnapshot = await this.repo.findRecognitionById(id);
    if (oldSnapshot && oldSnapshot.status !== "DRAFT") {
      throw new BadRequestError("下書き以外の仕入を削除するには削除申請が必要です");
    }
    return this.performRecognitionDeletion(c, id, oldSnapshot);
  }

  async performRecognitionDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    // TSK-018: 後の伝票とつながっている・仕訳を作った伝票は、理由付きの 400 で止める(物理削除の前に必ず確かめる)
    await assertPurchaseRecognitionDeletable(c.env, id);
    const oldSnapshot = knownSnapshot ?? (await this.repo.findRecognitionById(id));
    const associatedAttachments = await this.repo.findRecognitionAttachments(id);

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.deleteRecognitionItems(id);
    await tx.repo.deleteRecognitionAttachments(id);
    await tx.repo.deleteRecognition(id);
    await tx.commit();

    for (const att of associatedAttachments) {
      if (att.storageType === "R2" && att.attachmentR2Path) {
        try {
          await deleteFromPair({ primary: c.env.PURCHASE_RECOGNITIONS_BUCKET, legacy: c.env.QUATES_BUCKET }, att.attachmentR2Path);
        } catch (r2Err) {
          console.error("R2 delete error during purchase recognition removal:", r2Err);
        }
      }
    }
    // 差戻しで下書きに戻った伝票の場合、残っている差戻しの申請を閉じる(BUG-015)。
    // 直接削除・削除申請(下書きは直接削除)・承認不要時・削除の承認確定の、どの経路で消しても閉じる
    await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(createDb(c.env.DB), "purchase_recognitions", id);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "DELETE_PURCHASE_RECOGNITION", RESOURCE_KEY, id, oldSnapshot, null),
    );

    return {
      success: true,
      message: "仕入データおよび紐づくR2添付ファイルを完全に削除しました",
    };
  }

  async requestRecognitionDeletion(c: AppContext, id: string) {
    const recognition = await this.repo.findRecognitionById(id);
    if (!recognition) throw new NotFoundError("対象の仕入が見つかりません");

    if (recognition.status === "DRAFT") {
      return this.performRecognitionDeletion(c, id, recognition);
    }

    const employeeNumber = await this.repo.getFallbackOperatorId(c);
    const wfEnabled = await isPurchaseRecognitionWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);

    if (!wfEnabled) {
      return this.performRecognitionDeletion(c, id, recognition);
    }

    if (recognition.status !== "APPROVED") {
      throw new BadRequestError(
        "承認処理中の仕入は削除申請できません。処理完了後に再度お試しください。",
      );
    }

    // TSK-018: 削除できない伝票は、削除の申請を作る前に止める
    await assertPurchaseRecognitionDeletable(c.env, id);
    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateRecognition(id, {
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
        targetType: "purchase_recognitions",
        targetId: id,
        applicantId: applicantUserId,
        requestType: "DELETE",
        amount: recognition.totalAmount || 0,
        comment: `仕入[${id}]の削除申請`,
      },
      c,
    );

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `仕入[${id}]の削除申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_PURCHASE_RECOGNITION_DELETION", RESOURCE_KEY, id, recognition, {
        status: "PENDING_DELETION",
      }),
    );

    return { success: true, message: "仕入の削除を申請しました" };
  }
}
