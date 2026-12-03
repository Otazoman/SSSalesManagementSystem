import { syncAdvanceFromBilling, syncAdvanceFromPayment } from "../../platform/documents/advance-settlement";
/**
 * REQ-018: 入金・支払の消込の承認(1件ごと)。
 *  - sales_payment_receipts: 請求への入金(payment_receipts)。承認で承認済みにし、請求の消込額・消込状態を承認済みの合計で計算し直す。
 *    差戻し・取下げで差戻しにする(単体入金の紐づけで作った行は、単体入金の紐づけも元に戻す)。
 *  - sales_cash_receipts: 単体入金(cash_receipts)。承認で承認済み、差戻し・取下げで差戻し。
 *  - purchase_payment_disbursements: 支払の消込(payment_disbursements)。請求への入金と同じ形で支払の消込額を計算し直す。
 * 金額は入金(支払)額。請求・支払の集計を読み直して書くため、承認・差戻しの書き込みはその場で行う(requiresImmediateWrites)。
 * 差し戻した行は履歴として残し、消込額・仕訳には数えない(直す時はもう一度記録して申請する)。
 * REQ-030 手順2: 承認済みの入金・支払消込の取消の申請(requestType = DELETE)。申請中は取消申請中(PENDING_DELETION)にし、
 * 承認で削除して消込額を計算し直す(単体入金の紐づけで作った入金は、単体入金を未紐づけに戻す)。差戻し・取下げで承認済みに戻す。
 * 申請の後に仕訳にされていたら、承認を止める(仕訳にした消込は取り消せない)。
 */
import { and, eq, inArray, sql, sum } from "drizzle-orm";
import * as schema from "../../db/schema";
import { resolveEmployeeNumberByUserId } from "../../platform/repository/fallback-operator";
import { BadRequestError, NotFoundError } from "../../platform/http/http-error";
import { isJournalSourcePosted } from "../../platform/journal/journal-sources";
import { RECONCILIATION_COUNTED_STATUSES } from "../reconciliation-statuses";
import { autoPostJournal } from "../../platform/journal/auto-post-journal";
import { reconciliationStatusOf } from "../../platform/reconciliation/reconciliation-status";
import type {
  TargetAdapter,
  ApplyApprovedParams,
  ResolveAmountParams,
  TaskPreviewParams,
  TaskPreviewResult,
  HistoryPreviewParams,
  HistoryPreviewResult,
} from "./registry";
import type { AppDb } from "../../platform/db/create-db";


// ---- 請求への入金 ----

async function findPaymentReceipt(db: AppDb, id: string) {
  const [row] = await db.select().from(schema.paymentReceipts).where(eq(schema.paymentReceipts.id, id)).limit(1);
  return row ?? null;
}

// REQ-030 手順4a: 請求の消込額は「入金+差額 − 返金(承認済み)」。消込済みは消込額が合計と等しくなった時(合計がマイナスの請求にも対応)。
// 他の場所(返金の承認など)からも使う
export async function recalcBilling(db: AppDb, billingHeaderId: string, operator: string, now: Date) {
  const [header] = await db
    .select()
    .from(schema.billingHeaders)
    .where(eq(schema.billingHeaders.id, billingHeaderId))
    .limit(1);
  if (!header) return;
  const [row] = await db
    .select({ total: sql<number>`COALESCE(SUM(${schema.paymentReceipts.amount} + ${schema.paymentReceipts.adjustmentAmount}), 0)` })
    .from(schema.paymentReceipts)
    .where(
      and(
        eq(schema.paymentReceipts.billingHeaderId, billingHeaderId),
        inArray(schema.paymentReceipts.approvalStatus, [...RECONCILIATION_COUNTED_STATUSES]),
      ),
    );
  const [refunded] = await db
    .select({ total: sum(schema.refunds.amount) })
    .from(schema.refunds)
    .where(
      and(
        eq(schema.refunds.sourceType, "BILLING"),
        eq(schema.refunds.sourceId, billingHeaderId),
        eq(schema.refunds.approvalStatus, "APPROVED"),
      ),
    );
  const reconciledAmount = Number(row?.total || 0) - Number(refunded?.total || 0);
  await db
    .update(schema.billingHeaders)
    .set({
      reconciledAmount,
      reconciliationStatus: reconciliationStatusOf(reconciledAmount, header.totalAmount),
      updatedBy: operator,
      updatedAt: now,
    })
    .where(eq(schema.billingHeaders.id, billingHeaderId));
  // REQ-030 手順7: 前受請求なら、元の受注の前受済を付け直す
  await syncAdvanceFromBilling(db, billingHeaderId);
}

async function paymentReceiptPreview(db: AppDb, targetId: string) {
  const receipt = await findPaymentReceipt(db, targetId);
  if (!receipt) return null;
  const [billing] = await db
    .select()
    .from(schema.billingHeaders)
    .where(eq(schema.billingHeaders.id, receipt.billingHeaderId))
    .limit(1);
  return {
    targetName: `請求[${receipt.billingHeaderId}]への入金`,
    data: { ...receipt, partnerId: billing?.partnerId ?? null, billingTitle: billing?.title ?? null },
  };
}

export const paymentReceiptsAdapter: TargetAdapter = {
  // BUG-103: 入金は「請求管理」の承認フローを使う(請求と同じメニュー。documentKind で分けられる)
  async resolveFlowTarget() {
    return { requestType: "sales_billing", documentKind: "PAYMENT_RECEIPT" };
  },
  requiresImmediateWrites: true,
  async resolveAmount({ db, targetId }: ResolveAmountParams) {
    const receipt = await findPaymentReceipt(db, targetId);
    if (!receipt) throw new NotFoundError("対象の入金が存在しません");
    return Number(receipt.amount || 0);
  },
  async applyApproved({ db, reqParent, userId, now, scope }: ApplyApprovedParams) {
    const receipt = await findPaymentReceipt(db, reqParent.targetId);
    if (!receipt) throw new NotFoundError("対象の入金が存在しません");
    const operator = await resolveEmployeeNumberByUserId(db, userId);
    if (reqParent.requestType === "DELETE") {
      // REQ-030 手順2: 入金消込の取消の承認
      if (await isJournalSourcePosted(db, "payment_receipt", receipt.id)) {
        throw new BadRequestError("この入金は既に仕訳になっているため取り消せません。仕訳を反対仕訳で戻してから取り消してください");
      }
      if (receipt.cashReceiptId && (await isJournalSourcePosted(db, "cash_receipt_link", receipt.id))) {
        throw new BadRequestError("この紐づけは既に仕訳(仮受金の振替)になっているため解除できません");
      }
      if (receipt.adjustmentAmount > 0 && (await isJournalSourcePosted(db, "payment_receipt_adjustment", receipt.id))) {
        throw new BadRequestError("この入金の差額は既に仕訳になっているため取り消せません。仕訳を反対仕訳で戻してから取り消してください");
      }
      await db.delete(schema.paymentReceipts).where(eq(schema.paymentReceipts.id, receipt.id));
      if (receipt.cashReceiptId) {
        await db
          .update(schema.cashReceipts)
          .set({ status: "UNLINKED", billingHeaderId: null, linkedAt: null, updatedBy: operator, updatedAt: now })
          .where(eq(schema.cashReceipts.id, receipt.cashReceiptId));
      }
      await recalcBilling(db, receipt.billingHeaderId, operator, now);
      return;
    }
    await db
      .update(schema.paymentReceipts)
      .set({ approvalStatus: "APPROVED" })
      .where(eq(schema.paymentReceipts.id, receipt.id));
    await recalcBilling(db, receipt.billingHeaderId, operator, now);
    // REQ-030 手順4a: 差額を含めた入金が承認されたら、差額の仕訳を自動で起こす
    if (scope && receipt.adjustmentAmount > 0) {
      await autoPostJournal({
        db: scope.env.DB,
        dbJournal: scope.env.DB_JOURNAL,
        kind: "payment_receipt_adjustment",
        sourceRefId: receipt.id,
        performedById: operator,
        companySettings: scope.env.COMPANY_SETTINGS,
      });
    }
    // REQ-030 手順3: 単体入金の紐づけが承認されたら、仮受金の振替(仮受金 / 売掛金)の仕訳を自動で起こす
    if (scope && receipt.cashReceiptId) {
      await autoPostJournal({
        db: scope.env.DB,
        dbJournal: scope.env.DB_JOURNAL,
        kind: "cash_receipt_link",
        sourceRefId: receipt.id,
        performedById: operator,
      });
    }
  },
  async applyRemanded({ db, reqParent, now }: ApplyApprovedParams) {
    const receipt = await findPaymentReceipt(db, reqParent.targetId);
    if (!receipt) return;
    if (reqParent.requestType === "DELETE") {
      // REQ-030 手順2: 取消の申請の差戻し・取下げは、承認済みに戻す(消込額は取消申請中も数えているため変わらない)
      await db
        .update(schema.paymentReceipts)
        .set({ approvalStatus: "APPROVED" })
        .where(eq(schema.paymentReceipts.id, receipt.id));
      return;
    }
    await db
      .update(schema.paymentReceipts)
      .set({ approvalStatus: "REMANDED" })
      .where(eq(schema.paymentReceipts.id, receipt.id));
    // 単体入金の紐づけで作った入金は、単体入金を未紐づけに戻す(別の請求へ紐づけ直せるように)
    if (receipt.cashReceiptId) {
      await db
        .update(schema.cashReceipts)
        .set({ status: "UNLINKED", billingHeaderId: null, linkedAt: null, updatedAt: now })
        .where(eq(schema.cashReceipts.id, receipt.cashReceiptId));
    }
  },
  async getTaskPreview({ db, targetId }: TaskPreviewParams): Promise<TaskPreviewResult> {
    const live = await paymentReceiptPreview(db, targetId);
    return live ? { targetName: live.targetName, previewData: live.data } : { targetName: "不明な入金", previewData: null };
  },
  async getHistoryPreview({ db, targetId }: HistoryPreviewParams): Promise<HistoryPreviewResult> {
    const live = await paymentReceiptPreview(db, targetId);
    return { targetName: live?.targetName ?? "不明な入金", snapshotNew: live?.data ?? null, snapshotOld: null };
  },
  async resolveEditPath() {
    return "/sales/billing";
  },
};

// ---- 単体入金 ----

async function findCashReceipt(db: AppDb, id: string) {
  const [row] = await db.select().from(schema.cashReceipts).where(eq(schema.cashReceipts.id, id)).limit(1);
  return row ?? null;
}

async function setCashReceiptApproval(db: AppDb, id: string, approvalStatus: string, now: Date, operator?: string) {
  await db
    .update(schema.cashReceipts)
    .set({ approvalStatus, updatedAt: now, ...(operator ? { updatedBy: operator } : {}) })
    .where(eq(schema.cashReceipts.id, id));
}

export const cashReceiptsAdapter: TargetAdapter = {
  async resolveFlowTarget() {
    return { requestType: "sales_billing", documentKind: "CASH_RECEIPT" };
  },
  requiresImmediateWrites: true,
  async resolveAmount({ db, targetId }: ResolveAmountParams) {
    const receipt = await findCashReceipt(db, targetId);
    if (!receipt) throw new NotFoundError("対象の入金が存在しません");
    return Number(receipt.amount || 0);
  },
  async applyApproved({ db, reqParent, userId, now, scope }: ApplyApprovedParams) {
    if (!(await findCashReceipt(db, reqParent.targetId))) throw new NotFoundError("対象の入金が存在しません");
    const operator = await resolveEmployeeNumberByUserId(db, userId);
    await setCashReceiptApproval(db, reqParent.targetId, "APPROVED", now, operator);
    // REQ-030 手順3: 承認された単体入金は、仮受金(現金預金 / 仮受金)の仕訳を自動で起こす(作れなくても承認は取り消さない)
    if (scope) {
      await autoPostJournal({
        db: scope.env.DB,
        dbJournal: scope.env.DB_JOURNAL,
        kind: "cash_receipt",
        sourceRefId: reqParent.targetId,
        performedById: operator,
      });
    }
  },
  async applyRemanded({ db, reqParent, now }: ApplyApprovedParams) {
    if (!(await findCashReceipt(db, reqParent.targetId))) return;
    await setCashReceiptApproval(db, reqParent.targetId, "REMANDED", now);
  },
  async getTaskPreview({ db, targetId }: TaskPreviewParams): Promise<TaskPreviewResult> {
    const receipt = await findCashReceipt(db, targetId);
    return receipt
      ? { targetName: `単体入金[${receipt.id}]`, previewData: receipt }
      : { targetName: "不明な入金", previewData: null };
  },
  async getHistoryPreview({ db, targetId }: HistoryPreviewParams): Promise<HistoryPreviewResult> {
    const receipt = await findCashReceipt(db, targetId);
    return { targetName: receipt ? `単体入金[${receipt.id}]` : "不明な入金", snapshotNew: receipt, snapshotOld: null };
  },
  async resolveEditPath() {
    return "/sales/billing";
  },
};

// ---- 得意先への返金(REQ-030 手順4a。承認は「入金の承認」) ----

async function findRefund(db: AppDb, id: string) {
  const [row] = await db.select().from(schema.refunds).where(eq(schema.refunds.id, id)).limit(1);
  return row ?? null;
}

// REQ-030 手順4b: 仕入先からの返金は「支払管理」の承認フロー・支払の消込額・仕訳「返金(仕入先から)」を使う
function refundsAdapterOf(side: "CUSTOMER" | "SUPPLIER"): TargetAdapter {
  return {
  async resolveFlowTarget() {
    return side === "CUSTOMER"
      ? { requestType: "sales_billing", documentKind: "REFUND" }
      : { requestType: "purchase_payment", documentKind: "REFUND" };
  },
  requiresImmediateWrites: true,
  async resolveAmount({ db, targetId }: ResolveAmountParams) {
    const refund = await findRefund(db, targetId);
    if (!refund) throw new NotFoundError("対象の返金が存在しません");
    return Number(refund.amount || 0);
  },
  async applyApproved({ db, reqParent, userId, now, scope }: ApplyApprovedParams) {
    const refund = await findRefund(db, reqParent.targetId);
    if (!refund) throw new NotFoundError("対象の返金が存在しません");
    const operator = await resolveEmployeeNumberByUserId(db, userId);
    await db
      .update(schema.refunds)
      .set({ approvalStatus: "APPROVED", updatedBy: operator, updatedAt: now })
      .where(eq(schema.refunds.id, refund.id));
    if (refund.sourceType === "BILLING") await recalcBilling(db, refund.sourceId, operator, now);
    if (refund.sourceType === "PAYMENT") await recalcPayment(db, refund.sourceId, operator, now);
    // 承認された返金は、仕訳(仮受金・売掛金 / 現金預金、現金預金 / 仮払金・買掛金)を自動で起こす
    if (scope) {
      await autoPostJournal({
        db: scope.env.DB,
        dbJournal: scope.env.DB_JOURNAL,
        kind: side === "CUSTOMER" ? "refund_to_customer" : "refund_from_supplier",
        sourceRefId: refund.id,
        performedById: operator,
      });
    }
  },
  async applyRemanded({ db, reqParent, now }: ApplyApprovedParams) {
    if (!(await findRefund(db, reqParent.targetId))) return;
    await db.update(schema.refunds).set({ approvalStatus: "REMANDED", updatedAt: now }).where(eq(schema.refunds.id, reqParent.targetId));
  },
  async getTaskPreview({ db, targetId }: TaskPreviewParams): Promise<TaskPreviewResult> {
    const refund = await findRefund(db, targetId);
    return refund ? { targetName: `返金[${refund.id}]`, previewData: refund } : { targetName: "不明な返金", previewData: null };
  },
  async getHistoryPreview({ db, targetId }: HistoryPreviewParams): Promise<HistoryPreviewResult> {
    const refund = await findRefund(db, targetId);
    return { targetName: refund ? `返金[${refund.id}]` : "不明な返金", snapshotNew: refund, snapshotOld: null };
  },
  async resolveEditPath() {
    return side === "CUSTOMER" ? "/sales/billing" : "/purchase/payment";
  },
  };
}

export const customerRefundsAdapter = refundsAdapterOf("CUSTOMER");
export const supplierRefundsAdapter = refundsAdapterOf("SUPPLIER");

// ---- 単体支払(REQ-030 手順3b。単体入金と同じ形。承認は「支払消込の承認」) ----

async function findCashDisbursement(db: AppDb, id: string) {
  const [row] = await db.select().from(schema.cashDisbursements).where(eq(schema.cashDisbursements.id, id)).limit(1);
  return row ?? null;
}

async function setCashDisbursementApproval(db: AppDb, id: string, approvalStatus: string, now: Date, operator?: string) {
  await db
    .update(schema.cashDisbursements)
    .set({ approvalStatus, updatedAt: now, ...(operator ? { updatedBy: operator } : {}) })
    .where(eq(schema.cashDisbursements.id, id));
}

export const cashDisbursementsAdapter: TargetAdapter = {
  async resolveFlowTarget() {
    return { requestType: "purchase_payment", documentKind: "CASH_DISBURSEMENT" };
  },
  requiresImmediateWrites: true,
  async resolveAmount({ db, targetId }: ResolveAmountParams) {
    const disbursement = await findCashDisbursement(db, targetId);
    if (!disbursement) throw new NotFoundError("対象の単体支払が存在しません");
    return Number(disbursement.amount || 0);
  },
  async applyApproved({ db, reqParent, userId, now, scope }: ApplyApprovedParams) {
    if (!(await findCashDisbursement(db, reqParent.targetId))) throw new NotFoundError("対象の単体支払が存在しません");
    const operator = await resolveEmployeeNumberByUserId(db, userId);
    await setCashDisbursementApproval(db, reqParent.targetId, "APPROVED", now, operator);
    // 承認された単体支払は、仮払金(仮払金 / 現金預金)の仕訳を自動で起こす(作れなくても承認は取り消さない)
    if (scope) {
      await autoPostJournal({
        db: scope.env.DB,
        dbJournal: scope.env.DB_JOURNAL,
        kind: "cash_disbursement",
        sourceRefId: reqParent.targetId,
        performedById: operator,
      });
    }
  },
  async applyRemanded({ db, reqParent, now }: ApplyApprovedParams) {
    if (!(await findCashDisbursement(db, reqParent.targetId))) return;
    await setCashDisbursementApproval(db, reqParent.targetId, "REMANDED", now);
  },
  async getTaskPreview({ db, targetId }: TaskPreviewParams): Promise<TaskPreviewResult> {
    const disbursement = await findCashDisbursement(db, targetId);
    return disbursement
      ? { targetName: `単体支払[${disbursement.id}]`, previewData: disbursement }
      : { targetName: "不明な単体支払", previewData: null };
  },
  async getHistoryPreview({ db, targetId }: HistoryPreviewParams): Promise<HistoryPreviewResult> {
    const disbursement = await findCashDisbursement(db, targetId);
    return {
      targetName: disbursement ? `単体支払[${disbursement.id}]` : "不明な単体支払",
      snapshotNew: disbursement,
      snapshotOld: null,
    };
  },
  async resolveEditPath() {
    return "/purchase/payment";
  },
};

// ---- 支払の消込 ----

async function findDisbursement(db: AppDb, id: string) {
  const [row] = await db
    .select()
    .from(schema.paymentDisbursements)
    .where(eq(schema.paymentDisbursements.id, id))
    .limit(1);
  return row ?? null;
}

export async function recalcPayment(db: AppDb, paymentHeaderId: string, operator: string, now: Date) {
  const [header] = await db
    .select()
    .from(schema.paymentHeaders)
    .where(eq(schema.paymentHeaders.id, paymentHeaderId))
    .limit(1);
  if (!header) return;
  const [row] = await db
    .select({ total: sql<number>`COALESCE(SUM(${schema.paymentDisbursements.amount} + ${schema.paymentDisbursements.adjustmentAmount}), 0)` })
    .from(schema.paymentDisbursements)
    .where(
      and(
        eq(schema.paymentDisbursements.paymentHeaderId, paymentHeaderId),
        inArray(schema.paymentDisbursements.approvalStatus, [...RECONCILIATION_COUNTED_STATUSES]),
      ),
    );
  // REQ-030 手順4b: 消込額は「支払+差額 − 返金(承認済み)」。消込済みは消込額が合計と等しくなった時(合計がマイナスの支払にも対応)
  const [refunded] = await db
    .select({ total: sum(schema.refunds.amount) })
    .from(schema.refunds)
    .where(
      and(
        eq(schema.refunds.sourceType, "PAYMENT"),
        eq(schema.refunds.sourceId, paymentHeaderId),
        eq(schema.refunds.approvalStatus, "APPROVED"),
      ),
    );
  const reconciledAmount = Number(row?.total || 0) - Number(refunded?.total || 0);
  await db
    .update(schema.paymentHeaders)
    .set({
      reconciledAmount,
      reconciliationStatus: reconciliationStatusOf(reconciledAmount, header.totalAmount),
      updatedBy: operator,
      updatedAt: now,
    })
    .where(eq(schema.paymentHeaders.id, paymentHeaderId));
  // REQ-030 手順7: 前払の支払なら、元の発注の前払済を付け直す
  await syncAdvanceFromPayment(db, paymentHeaderId);
}

async function disbursementPreview(db: AppDb, targetId: string) {
  const disbursement = await findDisbursement(db, targetId);
  if (!disbursement) return null;
  const [payment] = await db
    .select()
    .from(schema.paymentHeaders)
    .where(eq(schema.paymentHeaders.id, disbursement.paymentHeaderId))
    .limit(1);
  return {
    targetName: `支払[${disbursement.paymentHeaderId}]の消込`,
    data: { ...disbursement, partnerId: payment?.partnerId ?? null, paymentTitle: payment?.title ?? null },
  };
}

export const paymentDisbursementsAdapter: TargetAdapter = {
  // BUG-103: 支払の消込は「支払管理」の承認フローを使う
  async resolveFlowTarget() {
    return { requestType: "purchase_payment", documentKind: "PAYMENT_DISBURSEMENT" };
  },
  requiresImmediateWrites: true,
  async resolveAmount({ db, targetId }: ResolveAmountParams) {
    const disbursement = await findDisbursement(db, targetId);
    if (!disbursement) throw new NotFoundError("対象の支払が存在しません");
    return Number(disbursement.amount || 0);
  },
  async applyApproved({ db, reqParent, userId, now, scope }: ApplyApprovedParams) {
    const disbursement = await findDisbursement(db, reqParent.targetId);
    if (!disbursement) throw new NotFoundError("対象の支払が存在しません");
    const operator = await resolveEmployeeNumberByUserId(db, userId);
    if (reqParent.requestType === "DELETE") {
      // REQ-030 手順2: 支払消込の取消の承認
      if (await isJournalSourcePosted(db, "payment_disbursement", disbursement.id)) {
        throw new BadRequestError("この支払は既に仕訳になっているため取り消せません。仕訳を反対仕訳で戻してから取り消してください");
      }
      if (
        disbursement.cashDisbursementId &&
        (await isJournalSourcePosted(db, "cash_disbursement_link", disbursement.id))
      ) {
        throw new BadRequestError("この紐づけは既に仕訳(仮払金の振替)になっているため解除できません");
      }
      if (
        disbursement.adjustmentAmount > 0 &&
        (await isJournalSourcePosted(db, "payment_disbursement_adjustment", disbursement.id))
      ) {
        throw new BadRequestError("この支払消込の差額は既に仕訳になっているため取り消せません。仕訳を反対仕訳で戻してから取り消してください");
      }
      await db.delete(schema.paymentDisbursements).where(eq(schema.paymentDisbursements.id, disbursement.id));
      if (disbursement.cashDisbursementId) {
        await db
          .update(schema.cashDisbursements)
          .set({ status: "UNLINKED", paymentHeaderId: null, linkedAt: null, updatedBy: operator, updatedAt: now })
          .where(eq(schema.cashDisbursements.id, disbursement.cashDisbursementId));
      }
      await recalcPayment(db, disbursement.paymentHeaderId, operator, now);
      return;
    }
    await db
      .update(schema.paymentDisbursements)
      .set({ approvalStatus: "APPROVED" })
      .where(eq(schema.paymentDisbursements.id, disbursement.id));
    await recalcPayment(db, disbursement.paymentHeaderId, operator, now);
    // REQ-030 手順4b: 差額を含めた支払消込が承認されたら、差額の仕訳を自動で起こす
    if (scope && disbursement.adjustmentAmount > 0) {
      await autoPostJournal({
        db: scope.env.DB,
        dbJournal: scope.env.DB_JOURNAL,
        kind: "payment_disbursement_adjustment",
        sourceRefId: disbursement.id,
        performedById: operator,
        companySettings: scope.env.COMPANY_SETTINGS,
      });
    }
    // REQ-030 手順3b: 単体支払の紐づけが承認されたら、仮払金の振替(買掛金 / 仮払金)の仕訳を自動で起こす
    if (scope && disbursement.cashDisbursementId) {
      await autoPostJournal({
        db: scope.env.DB,
        dbJournal: scope.env.DB_JOURNAL,
        kind: "cash_disbursement_link",
        sourceRefId: disbursement.id,
        performedById: operator,
      });
    }
  },
  async applyRemanded({ db, reqParent }: ApplyApprovedParams) {
    const disbursement = await findDisbursement(db, reqParent.targetId);
    if (!disbursement) return;
    if (reqParent.requestType === "DELETE") {
      // REQ-030 手順2: 取消の申請の差戻し・取下げは、承認済みに戻す
      await db
        .update(schema.paymentDisbursements)
        .set({ approvalStatus: "APPROVED" })
        .where(eq(schema.paymentDisbursements.id, reqParent.targetId));
      return;
    }
    await db
      .update(schema.paymentDisbursements)
      .set({ approvalStatus: "REMANDED" })
      .where(eq(schema.paymentDisbursements.id, reqParent.targetId));
    // REQ-030 手順3b: 単体支払の紐づけで作った支払消込は、単体支払を未紐づけに戻す(別の支払へ紐づけ直せるように)
    if (disbursement.cashDisbursementId) {
      await db
        .update(schema.cashDisbursements)
        .set({ status: "UNLINKED", paymentHeaderId: null, linkedAt: null })
        .where(eq(schema.cashDisbursements.id, disbursement.cashDisbursementId));
    }
  },
  async getTaskPreview({ db, targetId }: TaskPreviewParams): Promise<TaskPreviewResult> {
    const live = await disbursementPreview(db, targetId);
    return live ? { targetName: live.targetName, previewData: live.data } : { targetName: "不明な支払", previewData: null };
  },
  async getHistoryPreview({ db, targetId }: HistoryPreviewParams): Promise<HistoryPreviewResult> {
    const live = await disbursementPreview(db, targetId);
    return { targetName: live?.targetName ?? "不明な支払", snapshotNew: live?.data ?? null, snapshotOld: null };
  },
  async resolveEditPath() {
    return "/purchase/payment";
  },
};
