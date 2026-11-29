import { RECONCILIATION_COUNTED_STATUSES } from "../../../workflow-engine/reconciliation-statuses";
import { assertAdvancePaymentNotConsumed } from "../../../platform/documents/advance-settlement";
import { Context } from "hono";
import { Env } from "../../../types/env";
import { RefundsRepository } from "../../sales/refunds/refunds.repository";
import { RegisterPurchaseRefundPayload, SearchPurchaseRefundsQuery } from "./purchase-refunds.schema";
import { PaymentRepository } from "../payment/payment.repository";
import { CashDisbursementsRepository } from "../cash-disbursements/cash-disbursements.repository";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { isPaymentDisbursementWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { RECONCILIATION_TARGET_TYPES, startReconciliationApproval } from "../../../workflow-engine/start-reconciliation-approval";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { createDb } from "../../../platform/db/create-db";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { autoPostJournal } from "../../../platform/journal/auto-post-journal";
import { isJournalSourcePosted } from "../../../platform/journal/journal-sources";
import { recalcPayment } from "../../../workflow-engine/target-adapters/reconciliation.adapter";

export const RESOURCE_KEY = "purchase_refunds";
const DIRECTION = "FROM_SUPPLIER";

/**
 * REQ-030 手順4b: 仕入先からの返金(仕入先からの返金 sales/refunds と同じ形)。元の伝票とつなぐ:
 * - 単体支払(未紐づけ): 返してもらっていない残りまで。仕訳は「現金預金 / 仮払金」。返してもらった分は支払へ紐づけできない
 * - 支払(合計がマイナス): 払いすぎの額(消込額 − 合計)まで。仕訳は「現金預金 / 買掛金」。返金で残りが0円になると消込済み
 * 支払消込の承認が有効なら承認の申請を作り、承認された時に支払の消込額を計算し直し、仕訳を自動で起こす
 */
export class PurchaseRefundsService {
  constructor(private repo: RefundsRepository) {}

  list(query: SearchPurchaseRefundsQuery) {
    return this.repo.findMany(DIRECTION, query);
  }

  async getById(id: string) {
    const refund = await this.repo.findById(id);
    if (!refund || refund.direction !== DIRECTION) throw new NotFoundError("対象の返金が見つかりません");
    return refund;
  }

  // 元の伝票の取引先と、返してもらえる残り(承認申請中の返金も引く)
  private async resolveSource(c: Context<{ Bindings: Env }>, sourceType: string, sourceId: string) {
    if (sourceType === "CASH_DISBURSEMENT") {
      const disbursement = await new CashDisbursementsRepository(c.env.DB).findById(sourceId);
      if (!disbursement) throw new NotFoundError("返金の元の単体支払が見つかりません");
      if (disbursement.status !== "UNLINKED") {
        throw new BadRequestError("支払へ紐づけた単体支払は返金できません(紐づけを解除してから返金を登録してください)");
      }
      if (disbursement.approvalStatus !== "APPROVED") throw new BadRequestError("承認されていない単体支払は返金できません");
      const refundable = disbursement.amount - (await this.repo.sumBySource("CASH_DISBURSEMENT", sourceId));
      return { partnerId: disbursement.partnerId, refundable, label: `単体支払[${sourceId}]` };
    }
    const paymentRepo = new PaymentRepository(c.env.DB);
    const header = await paymentRepo.findHeaderById(sourceId);
    if (!header) throw new NotFoundError("返金の元の支払が見つかりません");
    // REQ-030 手順6: 前払の支払は、支払った前渡金(返金済み・承認申請中の返金を引く)まで返金を登録できる(元の発注で仕入を作る前だけ)
    if (header.paymentType === "ADVANCE") {
      await assertAdvancePaymentNotConsumed(c.env.DB, sourceId, "前渡金の返金を登録");
      // 差額(振込手数料など)は支払っていないため、返してもらう額に入れない
      const adjusted = (await paymentRepo.findDisbursementsByHeaderId(sourceId))
        .filter((r) => RECONCILIATION_COUNTED_STATUSES.includes(r.approvalStatus as (typeof RECONCILIATION_COUNTED_STATUSES)[number]))
        .reduce((total, r) => total + (r.adjustmentAmount ?? 0), 0);
      const refundable =
        (await paymentRepo.sumReconciledAmount(sourceId)) - adjusted - (await this.repo.sumBySource("PAYMENT", sourceId, ["PENDING"]));
      return { partnerId: header.partnerId, refundable, label: `前払の支払[${sourceId}]` };
    }
    if (header.totalAmount >= 0) {
      throw new BadRequestError("返金を登録できるのは、合計がマイナスの支払だけです(払いすぎた支払は単体支払として返金を登録してください)");
    }
    // 払いすぎの額 = 消込額(返金済みを引いた額) − 合計。承認申請中の返金も引く
    const over = (await paymentRepo.sumReconciledAmount(sourceId)) - header.totalAmount;
    const refundable = over - (await this.repo.sumBySource("PAYMENT", sourceId, ["PENDING"]));
    return { partnerId: header.partnerId, refundable, label: `支払[${sourceId}]` };
  }

  async register(c: Context<{ Bindings: Env }>, body: RegisterPurchaseRefundPayload) {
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
    const approvalEnabled = await isPaymentDisbursementWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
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
      logAuditEvent(c, "CREATE_PURCHASE_REFUND", RESOURCE_KEY, id, null, { ...body, id, approvalStatus: approvalEnabled ? "PENDING" : "APPROVED" }),
    );

    if (approvalEnabled) {
      await startReconciliationApproval(
        c,
        {
          targetType: RECONCILIATION_TARGET_TYPES.supplierRefund,
          targetId: id,
          amount: body.amount,
          comment: `${source.label}の返金 ¥${body.amount.toLocaleString()} の承認申請`,
        },
        workflowTx!,
      );
      return { success: true, id, message: "返金を登録し、承認を申請しました(承認されると消込に反映し、仕訳を作ります)" };
    }

    if (body.sourceType === "PAYMENT") {
      await recalcPayment(createDb(c.env.DB), body.sourceId, operator, now);
    }
    const journal = await autoPostJournal({
      db: c.env.DB,
      dbJournal: c.env.DB_JOURNAL,
      kind: "refund_from_supplier",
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
    if (await isJournalSourcePosted(createDb(c.env.DB), "refund_from_supplier", id)) {
      throw new BadRequestError("この返金は既に仕訳になっているため削除できません。仕訳を反対仕訳で戻してから削除してください");
    }
    await this.repo.delete(id);
    const operator = await this.repo.getFallbackOperatorId(c);
    if (refund.sourceType === "PAYMENT" && refund.approvalStatus === "APPROVED") {
      await recalcPayment(createDb(c.env.DB), refund.sourceId, operator, new Date());
    }
    if (refund.approvalStatus === "REMANDED") {
      await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(createDb(c.env.DB), RECONCILIATION_TARGET_TYPES.supplierRefund, id);
    }
    c.executionCtx.waitUntil(logAuditEvent(c, "DELETE_PURCHASE_REFUND", RESOURCE_KEY, id, refund, null));
    return { success: true, message: "返金を削除しました" };
  }
}
