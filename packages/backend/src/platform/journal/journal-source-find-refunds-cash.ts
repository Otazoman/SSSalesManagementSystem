import { drizzle } from "drizzle-orm/d1";
import { and, eq, sql } from "drizzle-orm";
import * as schema from "../../db/schema";
import type { JournalSourceForPosting, JournalSourceKind } from "./journal-source-kinds";
import {
  advanceDocumentType,
  cashDisbursementLinkDescription,
  cashReceiptLinkDescription,
  notApprovedReason,
  refundDescription,
  refundDocumentType,
} from "./journal-source-descriptions";

// 仕訳にする1件の伝票の内容を調べる(返金、単体支払の振替、単体支払、単体入金の振替・入金)。cash_receipt は残りの種別すべて
export async function findSourceRefundsCash(
  db: D1Database,
  kind: JournalSourceKind,
  id: string,
): Promise<JournalSourceForPosting> {
  const mainDb = drizzle(db, { schema });

  if (kind === "refund_to_customer" || kind === "refund_from_supplier") {
    const rows = await mainDb
      .select({
        date: schema.refunds.refundDate,
        amount: schema.refunds.amount,
        direction: schema.refunds.direction,
        sourceType: schema.refunds.sourceType,
        sourceId: schema.refunds.sourceId,
        // REQ-030 手順6: 前受請求・前払の支払の返金か(前受金 / 前渡金の組で仕訳する)
        sourceIsAdvance: sql<number>`CASE WHEN (${schema.refunds.sourceType} = 'BILLING' AND EXISTS (SELECT 1 FROM ${schema.billingHeaders} WHERE ${schema.billingHeaders.id} = ${schema.refunds.sourceId} AND ${schema.billingHeaders.billingType} = 'ADVANCE')) OR (${schema.refunds.sourceType} = 'PAYMENT' AND EXISTS (SELECT 1 FROM ${schema.paymentHeaders} WHERE ${schema.paymentHeaders.id} = ${schema.refunds.sourceId} AND ${schema.paymentHeaders.paymentType} = 'ADVANCE')) THEN 1 ELSE 0 END`,
        approvalStatus: schema.refunds.approvalStatus,
        partnerName: schema.partners.name,
      })
      .from(schema.refunds)
      .innerJoin(schema.partners, eq(schema.partners.id, schema.refunds.partnerId))
      .where(eq(schema.refunds.id, id))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      date: r.date,
      amount: r.amount,
      documentType: Number(r.sourceIsAdvance) === 1 ? "ADVANCE" : refundDocumentType(r.sourceType),
      description: refundDescription(r.partnerName, r.sourceType, r.sourceId),
      excludedReason:
        r.direction !== (kind === "refund_to_customer" ? "TO_CUSTOMER" : "FROM_SUPPLIER")
          ? kind === "refund_to_customer"
            ? "得意先への返金ではありません"
            : "仕入先からの返金ではありません"
          : notApprovedReason(r.approvalStatus, "返金"),
    };
  }

  if (kind === "cash_disbursement_link") {
    const rows = await mainDb
      .select({
        date: schema.paymentDisbursements.reconciledAt,
        amount: schema.paymentDisbursements.amount,
        cashDisbursementId: schema.paymentDisbursements.cashDisbursementId,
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
      documentType: advanceDocumentType(r.paymentType),
      description: cashDisbursementLinkDescription(r.partnerName, r.cashDisbursementId, r.paymentHeaderId),
      excludedReason: !r.cashDisbursementId
        ? "単体支払の紐づけで作った支払消込ではありません"
        : notApprovedReason(r.approvalStatus, "支払"),
    };
  }

  if (kind === "cash_disbursement") {
    const rows = await mainDb
      .select({
        date: schema.cashDisbursements.disbursementDate,
        amount: schema.cashDisbursements.amount,
        approvalStatus: schema.cashDisbursements.approvalStatus,
        partnerName: schema.partners.name,
      })
      .from(schema.cashDisbursements)
      .innerJoin(schema.partners, eq(schema.partners.id, schema.cashDisbursements.partnerId))
      .where(eq(schema.cashDisbursements.id, id))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      date: r.date,
      amount: r.amount,
      description: `仮払 ${r.partnerName} 単体支払[${id}]`,
      excludedReason: notApprovedReason(r.approvalStatus, "支払"),
    };
  }

  if (kind === "cash_receipt_link") {
    const rows = await mainDb
      .select({
        date: schema.paymentReceipts.reconciledAt,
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
    // 古いデータの判定: ADVANCE_RECEIPT(前受金)で仕訳済みの単体入金か。今の作りでは前受金の仕訳を作らない
    const oldStyle =
      r.cashReceiptId &&
      (await mainDb
        .select({ id: schema.journalPostingEvents.id })
        .from(schema.journalPostingEvents)
        .where(
          and(
            eq(schema.journalPostingEvents.sourceType, "cash_receipt"),
            eq(schema.journalPostingEvents.sourceRefId, r.cashReceiptId),
            eq(schema.journalPostingEvents.eventType, "ADVANCE_RECEIPT"),
          ),
        )
        .limit(1)).length > 0;
    return {
      date: r.date,
      amount: r.amount,
      documentType: advanceDocumentType(r.billingType),
      description: cashReceiptLinkDescription(r.partnerName, r.cashReceiptId, r.billingHeaderId),
      excludedReason: !r.cashReceiptId
        ? "単体入金の紐づけで作った入金消込ではありません"
        : oldStyle
          ? "この単体入金は以前の作り(前受金)で仕訳済みのため、振替の仕訳は作りません(売上の仕訳で充当済み、または会計ソフトで整理してください)"
          : notApprovedReason(r.approvalStatus, "入金"),
    };
  }

  const rows = await mainDb
    .select({
      date: schema.cashReceipts.receiptDate,
      amount: schema.cashReceipts.amount,
      approvalStatus: schema.cashReceipts.approvalStatus,
      partnerName: schema.partners.name,
    })
    .from(schema.cashReceipts)
    .innerJoin(schema.partners, eq(schema.partners.id, schema.cashReceipts.partnerId))
    .where(eq(schema.cashReceipts.id, id))
    .limit(1);
  const r = rows[0];
  if (!r) return null;
  return {
    date: r.date,
    amount: r.amount,
    description: `仮受 ${r.partnerName} 単体入金[${id}]`,
    excludedReason: notApprovedReason(r.approvalStatus, "入金"),
  };
}
