import { drizzle } from "drizzle-orm/d1";
import { eq, sql } from "drizzle-orm";
import * as schema from "../../db/schema";
import type { JournalSourceForPosting, JournalSourceKind } from "./journal-source-kinds";
import { adjustmentDescription, adjustmentDocumentType, advanceDocumentType, disbursementAdjustmentDescription, notApprovedReason } from "./journal-source-descriptions";

// 仕訳にする1件の伝票の内容を調べる(発注・受注・入金・支払・差額)。除外の理由は excludedReason に入れる
export async function findSourceOrdersPayments(
  db: D1Database,
  kind: JournalSourceKind,
  id: string,
): Promise<JournalSourceForPosting> {
  const mainDb = drizzle(db, { schema });

  if (kind === "purchase_order") {
    const rows = await mainDb
      .select({
        date: schema.orders.paidAt,
        orderDate: schema.orders.orderDate,
        amount: schema.orders.totalAmount,
        projectId: schema.orders.projectId,
        isPaid: schema.orders.isPaid,
        hasAdvancePayment: sql<number>`EXISTS (SELECT 1 FROM ${schema.paymentHeaders} WHERE ${schema.paymentHeaders.orderId} = ${schema.orders.id} AND ${schema.paymentHeaders.paymentType} = 'ADVANCE')`,
      })
      .from(schema.orders)
      .where(eq(schema.orders.id, id))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      date: r.date ?? r.orderDate,
      amount: r.amount,
      description: `発注[${id}]の前払`,
      projectId: r.projectId,
      excludedReason: Number(r.hasAdvancePayment) === 1
        ? "この発注は前払の支払で支払ったため、支払消込の仕訳(前渡金 / 現金預金)で計上します"
        : r.isPaid
          ? undefined
          : "この発注は前払済みではないため仕訳にできません",
    };
  }

  if (kind === "sales_order") {
    const rows = await mainDb
      .select({
        date: schema.salesOrders.prepaidAt,
        orderDate: schema.salesOrders.orderDate,
        amount: schema.salesOrders.totalAmount,
        projectId: schema.salesOrders.projectId,
        isPrepaid: schema.salesOrders.isPrepaid,
        hasAdvanceBilling: sql<number>`EXISTS (SELECT 1 FROM ${schema.billingHeaders} WHERE ${schema.billingHeaders.salesOrderId} = ${schema.salesOrders.id} AND ${schema.billingHeaders.billingType} = 'ADVANCE')`,
      })
      .from(schema.salesOrders)
      .where(eq(schema.salesOrders.id, id))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      date: r.date ?? r.orderDate,
      amount: r.amount,
      description: `受注[${id}]の前受`,
      projectId: r.projectId,
      excludedReason: Number(r.hasAdvanceBilling) === 1
        ? "この受注は前受請求で入金を受けたため、入金消込の仕訳(現金預金 / 前受金)で計上します"
        : r.isPrepaid
          ? undefined
          : "この受注は前受済みではないため仕訳にできません",
    };
  }

  if (kind === "payment_receipt") {
    const rows = await mainDb
      .select({
        date: schema.paymentReceipts.receivedDate,
        amount: schema.paymentReceipts.amount,
        cashReceiptId: schema.paymentReceipts.cashReceiptId,
        billingHeaderId: schema.paymentReceipts.billingHeaderId,
        billingType: schema.billingHeaders.billingType,
        approvalStatus: schema.paymentReceipts.approvalStatus,
        partnerName: schema.partners.name,
      })
      .from(schema.paymentReceipts)
      .innerJoin(schema.billingHeaders, eq(schema.billingHeaders.id, schema.paymentReceipts.billingHeaderId))
      .innerJoin(schema.partners, eq(schema.partners.id, schema.billingHeaders.partnerId))
      .where(eq(schema.paymentReceipts.id, id))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      date: r.date,
      amount: r.amount,
      documentType: advanceDocumentType(r.billingType),
      description: `入金 ${r.partnerName} 請求[${r.billingHeaderId}]`,
      excludedReason: r.cashReceiptId
        ? `この入金消込は単体入金[${r.cashReceiptId}]の紐づけで作られたもので、現金は単体入金の時点で仕訳し、紐づけは「仮受の振替」で仕訳します`
        : notApprovedReason(r.approvalStatus, "入金"),
    };
  }

  if (kind === "payment_disbursement") {
    const rows = await mainDb
      .select({
        date: schema.paymentDisbursements.paidDate,
        amount: schema.paymentDisbursements.amount,
        paymentHeaderId: schema.paymentDisbursements.paymentHeaderId,
        paymentType: schema.paymentHeaders.paymentType,
        approvalStatus: schema.paymentDisbursements.approvalStatus,
        cashDisbursementId: schema.paymentDisbursements.cashDisbursementId,
        partnerName: schema.partners.name,
      })
      .from(schema.paymentDisbursements)
      .innerJoin(schema.paymentHeaders, eq(schema.paymentHeaders.id, schema.paymentDisbursements.paymentHeaderId))
      .innerJoin(schema.partners, eq(schema.partners.id, schema.paymentHeaders.partnerId))
      .where(eq(schema.paymentDisbursements.id, id))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      date: r.date,
      amount: r.amount,
      documentType: advanceDocumentType(r.paymentType),
      description: `支払 ${r.partnerName} 支払[${r.paymentHeaderId}]`,
      excludedReason: r.cashDisbursementId
        ? `この支払消込は単体支払[${r.cashDisbursementId}]の紐づけで作られたもので、現金は単体支払の時点で仕訳し、紐づけは「仮払の振替」で仕訳します`
        : notApprovedReason(r.approvalStatus, "支払"),
    };
  }

  if (kind === "payment_receipt_adjustment") {
    const rows = await mainDb
      .select({
        date: schema.paymentReceipts.receivedDate,
        amount: schema.paymentReceipts.adjustmentAmount,
        reason: schema.paymentReceipts.adjustmentReason,
        billingHeaderId: schema.paymentReceipts.billingHeaderId,
        billingType: schema.billingHeaders.billingType,
        approvalStatus: schema.paymentReceipts.approvalStatus,
        partnerName: schema.partners.name,
      })
      .from(schema.paymentReceipts)
      .innerJoin(schema.billingHeaders, eq(schema.billingHeaders.id, schema.paymentReceipts.billingHeaderId))
      .innerJoin(schema.partners, eq(schema.partners.id, schema.billingHeaders.partnerId))
      .where(eq(schema.paymentReceipts.id, id))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      date: r.date,
      amount: r.amount,
      documentType: adjustmentDocumentType(r.billingType, r.reason),
      description: adjustmentDescription(r.partnerName, r.reason, r.billingHeaderId),
      excludedReason: r.amount > 0 ? notApprovedReason(r.approvalStatus, "入金") : "この入金には差額がありません",
    };
  }

  if (kind === "payment_disbursement_adjustment") {
    const rows = await mainDb
      .select({
        date: schema.paymentDisbursements.paidDate,
        amount: schema.paymentDisbursements.adjustmentAmount,
        reason: schema.paymentDisbursements.adjustmentReason,
        paymentHeaderId: schema.paymentDisbursements.paymentHeaderId,
        paymentType: schema.paymentHeaders.paymentType,
        approvalStatus: schema.paymentDisbursements.approvalStatus,
        partnerName: schema.partners.name,
      })
      .from(schema.paymentDisbursements)
      .innerJoin(schema.paymentHeaders, eq(schema.paymentHeaders.id, schema.paymentDisbursements.paymentHeaderId))
      .innerJoin(schema.partners, eq(schema.partners.id, schema.paymentHeaders.partnerId))
      .where(eq(schema.paymentDisbursements.id, id))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      date: r.date,
      amount: r.amount,
      documentType: adjustmentDocumentType(r.paymentType, r.reason),
      description: disbursementAdjustmentDescription(r.partnerName, r.reason, r.paymentHeaderId),
      excludedReason: r.amount > 0 ? notApprovedReason(r.approvalStatus, "支払") : "この支払消込には差額がありません",
    };
  }
  throw new Error(`想定外の伝票種別です: ${kind}`);
}
