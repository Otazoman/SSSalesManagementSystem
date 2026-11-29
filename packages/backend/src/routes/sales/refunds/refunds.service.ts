import { RECONCILIATION_COUNTED_STATUSES } from "../../../workflow-engine/reconciliation-statuses";
import { assertAdvanceBillingNotConsumed } from "../../../platform/documents/advance-settlement";
import { Context } from "hono";
import { Env } from "../../../types/env";
import { RefundsRepository } from "./refunds.repository";
import { RegisterRefundPayload, SearchRefundsQuery } from "./refunds.schema";
import { BillingRepository } from "../billing/billing.repository";
import { CashReceiptsRepository } from "../cash-receipts/cash-receipts.repository";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { isCashReceiptWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { RECONCILIATION_TARGET_TYPES, startReconciliationApproval } from "../../../workflow-engine/start-reconciliation-approval";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { createDb } from "../../../platform/db/create-db";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { autoPostJournal } from "../../../platform/journal/auto-post-journal";
import { isJournalSourcePosted } from "../../../platform/journal/journal-sources";
import { recalcBilling } from "../../../workflow-engine/target-adapters/reconciliation.adapter";

export const RESOURCE_KEY = "sales_refunds";
const DIRECTION = "TO_CUSTOMER";

/**
 * REQ-030 手順4a: 得意先への返金。元の伝票とつなぐ:
 * - 単体入金(未紐づけ): 返していない残りまで。仕訳は「仮受金 / 現金預金」。返した分は請求へ紐づけできない
 * - 請求(合計がマイナス): 受け取りすぎの額(消込額 − 合計)まで。仕訳は「売掛金 / 現金預金」。返金で残りが0円になると消込済み
 * 入金の承認が有効なら承認の申請を作り、承認された時に請求の消込額を計算し直し、仕訳を自動で起こす
 */
export class RefundsService {
  constructor(private repo: RefundsRepository) {}

  list(query: SearchRefundsQuery) {
    return this.repo.findMany(DIRECTION, query);
  }

  async getById(id: string) {
    const refund = await this.repo.findById(id);
    if (!refund || refund.direction !== DIRECTION) throw new NotFoundError("対象の返金が見つかりません");
    return refund;
  }

  // 元の伝票の取引先と、返せる残り(承認申請中の返金も引く)
  private async resolveSource(c: Context<{ Bindings: Env }>, sourceType: string, sourceId: string) {
    if (sourceType === "CASH_RECEIPT") {
      const receipt = await new CashReceiptsRepository(c.env.DB).findById(sourceId);
      if (!receipt) throw new NotFoundError("返金の元の単体入金が見つかりません");
      if (receipt.status !== "UNLINKED") throw new BadRequestError("請求へ紐づけた単体入金は返金できません(紐づけを解除してから返金してください)");
      if (receipt.approvalStatus !== "APPROVED") throw new BadRequestError("承認されていない単体入金は返金できません");
      const refundable = receipt.amount - (await this.repo.sumBySource("CASH_RECEIPT", sourceId));
      return { partnerId: receipt.partnerId, refundable, label: `単体入金[${sourceId}]` };
    }
    const billingRepo = new BillingRepository(c.env.DB);
    const header = await billingRepo.findHeaderById(sourceId);
    if (!header) throw new NotFoundError("返金の元の請求が見つかりません");
    // REQ-030 手順6: 前受請求は、受け取った前受金(返金済み・承認申請中の返金を引く)まで返金できる(元の受注で売上を作る前だけ)
    if (header.billingType === "ADVANCE") {
      await assertAdvanceBillingNotConsumed(c.env.DB, sourceId, "前受金を返金");
      // 差額(振込手数料など)は受け取っていないため、返せる額に入れない
      const adjusted = (await billingRepo.findPaymentReceiptsByHeaderId(sourceId))
        .filter((r) => RECONCILIATION_COUNTED_STATUSES.includes(r.approvalStatus as (typeof RECONCILIATION_COUNTED_STATUSES)[number]))
        .reduce((total, r) => total + (r.adjustmentAmount ?? 0), 0);
      const refundable =
        (await billingRepo.sumReconciledAmount(sourceId)) - adjusted - (await this.repo.sumBySource("BILLING", sourceId, ["PENDING"]));
      return { partnerId: header.partnerId, refundable, label: `前受請求[${sourceId}]` };
    }
    if (header.totalAmount >= 0) {
      throw new BadRequestError("返金できるのは、合計がマイナスの請求だけです(受け取りすぎた入金は単体入金として返金してください)");
    }
    // 受け取りすぎの額 = 消込額(返金済みを引いた額) − 合計。承認申請中の返金も引く
    const over = (await billingRepo.sumReconciledAmount(sourceId)) - header.totalAmount;
    const refundable = over - (await this.repo.sumBySource("BILLING", sourceId, ["PENDING"]));
    return { partnerId: header.partnerId, refundable, label: `請求[${sourceId}]` };
  }

  async register(c: Context<{ Bindings: Env }>, body: RegisterRefundPayload) {
    const refundDate = new Date(body.refundDate);
    if (Number.isNaN(refundDate.getTime())) throw new BadRequestError("返金日が不正です");
    const source = await this.resolveSource(c, body.sourceType, body.sourceId);
    if (source.refundable <= 0) throw new BadRequestError(`${source.label}には返金できる残りがありません`);
    if (body.amount > source.refundable) {
      throw new BadRequestError(
        `返金額(¥${body.amount.toLocaleString()})が、${source.label}の返金できる残り(¥${source.refundable.toLocaleString()})を超えています`,
      );
    }

    const operator = await this.repo.getFallbackOperatorId(c);
    const id = await resolveConfiguredDocumentId(c, "refund", (candidate) => this.repo.existsId(candidate), null);
    const now = new Date();
    const approvalEnabled = await isCashReceiptWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
    const workflowTx = approvalEnabled ? recordWritesForBatch(this.repo) : null;
    await (workflowTx?.repo ?? this.repo).insert({
      id,
      direction: DIRECTION,
      partnerId: source.partnerId,
      refundDate,
      amount: body.amount,
      method: body.method ?? "BANK_TRANSFER",
      memo: body.memo || null,
      sourceType: body.sourceType,
      sourceId: body.sourceId,
      approvalStatus: approvalEnabled ? "PENDING" : "APPROVED",
      createdBy: operator,
      createdAt: now,
      updatedBy: operator,
      updatedAt: now,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "CREATE_REFUND", RESOURCE_KEY, id, null, { ...body, id, approvalStatus: approvalEnabled ? "PENDING" : "APPROVED" }),
    );

    if (approvalEnabled) {
      await startReconciliationApproval(
        c,
        {
          targetType: RECONCILIATION_TARGET_TYPES.customerRefund,
          targetId: id,
          amount: body.amount,
          comment: `${source.label}の返金 ¥${body.amount.toLocaleString()} の承認申請`,
        },
        workflowTx!,
      );
      return { success: true, id, message: "返金を登録し、承認を申請しました(承認されると消込に反映し、仕訳を作ります)" };
    }

    if (body.sourceType === "BILLING") {
      await recalcBilling(createDb(c.env.DB), body.sourceId, operator, now);
    }
    const journal = await autoPostJournal({
      db: c.env.DB,
      dbJournal: c.env.DB_JOURNAL,
      kind: "refund_to_customer",
      sourceRefId: id,
      performedById: operator,
    });
    return { success: true, id, message: `返金を登録しました(${journal.note})`, journalPosted: journal.posted };
  }

  // 仕訳にする前の返金だけ削除できる(承認申請中は申請を取り下げてから)
  async remove(c: Context<{ Bindings: Env }>, id: string) {
    const refund = await this.getById(id);
    if (refund.approvalStatus === "PENDING") {
      throw new BadRequestError("承認申請中の返金は削除できません(申請を取り下げてから削除してください)");
    }
    if (await isJournalSourcePosted(createDb(c.env.DB), "refund_to_customer", id)) {
      throw new BadRequestError("この返金は既に仕訳になっているため削除できません。仕訳を反対仕訳で戻してから削除してください");
    }
    await this.repo.delete(id);
    const operator = await this.repo.getFallbackOperatorId(c);
    if (refund.sourceType === "BILLING" && refund.approvalStatus === "APPROVED") {
      await recalcBilling(createDb(c.env.DB), refund.sourceId, operator, new Date());
    }
    if (refund.approvalStatus === "REMANDED") {
      await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(createDb(c.env.DB), RECONCILIATION_TARGET_TYPES.customerRefund, id);
    }
    c.executionCtx.waitUntil(logAuditEvent(c, "DELETE_REFUND", RESOURCE_KEY, id, refund, null));
    return { success: true, message: "返金を削除しました" };
  }
}
