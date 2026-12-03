import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { createDb } from "../../../platform/db/create-db";
import { getSession } from "../../../platform/auth/get-session";
import { assertQuoteDeletable } from "../../../platform/documents/deletion-guards";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isQuoteWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { QuoteRepository } from "./quote.repository";
import { RESOURCE_KEY } from "./quote-constants";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 見積の削除(直接削除・削除申請)。下書きは直接削除、承認済みは削除承認の申請を作る
export class QuoteDeleteService {
  private repo: QuoteRepository;
  private scope: RequestScope;

  constructor(repo: QuoteRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // 7. 見積削除(直接削除。下書き(DRAFT)のみ許可。それ以外はrequestQuoteDeletion経由の削除申請が必要)
  async deleteQuote(c: AppContext, id: string) {
    const oldSnapshot = await this.repo.findQuoteById(id);
    if (oldSnapshot && oldSnapshot.status !== "DRAFT") {
      throw new BadRequestError(
        "下書き以外の見積を削除するには削除申請が必要です",
      );
    }
    return this.performQuoteDeletion(c, id, oldSnapshot);
  }

  // 見積の物理削除本体(R2添付削除込み)。ステータスによるガードは行わない。
  // deleteQuote(直接削除)・requestQuoteDeletion(承認不要時)・
  // quotes.adapter.ts(DELETE承認確定時)から呼ばれる
  async performQuoteDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    // TSK-018: 後の伝票とつながっている・仕訳を作った伝票は、理由付きの 400 で止める(物理削除の前に必ず確かめる)
    await assertQuoteDeletable(c.env, id);
    const oldSnapshot = knownSnapshot ?? (await this.repo.findQuoteById(id));
    const associatedAttachments = await this.repo.findQuoteAttachments(id);

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.deleteQuoteItems(id);
    await tx.repo.deleteQuoteAttachments(id);
    await tx.repo.deleteQuote(id);
    await tx.commit();

    for (const att of associatedAttachments) {
      if (att.storageType === "R2" && att.attachmentR2Path) {
        try {
          await c.env.QUATES_BUCKET.delete(att.attachmentR2Path);
        } catch (r2Err) {
          console.error("R2 delete error during quote removal:", r2Err);
        }
      }
    }
    // 差戻しで下書きに戻った伝票の場合、残っている差戻しの申請を閉じる(BUG-015)。
    // 直接削除・削除申請(下書きは直接削除)・承認不要時・削除の承認確定の、どの経路で消しても閉じる
    await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(createDb(c.env.DB), "sales_quotes", id);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "DELETE_QUOTE", RESOURCE_KEY, id, oldSnapshot, null),
    );

    return {
      success: true,
      message: "見積データおよび紐づくR2添付ファイルを完全に削除しました",
    };
  }

  // Item4-e: 見積の削除申請(DRAFTかつ未申請なら承認不要で直接削除、APPROVEDなら削除承認申請)
  async requestQuoteDeletion(c: AppContext, id: string) {
    const quote = await this.repo.findQuoteById(id);
    if (!quote) throw new NotFoundError("対象の見積が見つかりません");

    if (quote.status === "DRAFT") {
      return this.performQuoteDeletion(c, id, quote);
    }

    const employeeNumber = await this.repo.getFallbackOperatorId(c);
    const wfEnabled = await isQuoteWorkflowGloballyEnabled(
      c.env.COMPANY_SETTINGS,
    );

    // 承認機能が無効な場合はpartners(取引先マスタ)と同様、ステータスに関わらず直接削除する
    // (会社設定でいったん無効化してから削除、という運用に対応するため)
    if (!wfEnabled) {
      return this.performQuoteDeletion(c, id, quote);
    }

    if (quote.status !== "APPROVED") {
      throw new BadRequestError(
        "承認処理中の見積は削除申請できません。処理完了後に再度お試しください。",
      );
    }

    // TSK-018: 削除できない伝票は、削除の申請を作る前に止める
    await assertQuoteDeletable(c.env, id);
    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateQuote(id, {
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
      targetType: "sales_quotes",
      targetId: id,
      applicantId: applicantUserId,
      requestType: "DELETE",
      amount: quote.totalAmount || 0,
      comment: `見積[${id}]の削除申請`,
    }, c);

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `見積[${id}]の削除申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_QUOTE_DELETION", RESOURCE_KEY, id, quote, {
      status: "PENDING_DELETION",
    }),
    );

    return { success: true, message: "見積の削除を申請しました" };
  }
}
