import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import * as schema from "../../db/schema";
import { JOURNAL_SOURCE_DEFINITIONS, type JournalSourceCandidate, type JournalSourceKind, type ListJournalSourcesQuery } from "./journal-source-kinds";
import { dateRange, notYetPosted } from "./journal-source-posted";
import { advanceDocumentType, cashDisbursementLinkDescription, refundDescription, refundDocumentType } from "./journal-source-descriptions";

// 未転記の一覧(返金、単体支払の振替、単体支払、単体入金)。cash_receipt は、ここに来た残りの種別すべて(以前の既定と同じ)
export async function listUnpostedRefundAndCashSources(
  db: D1Database,
  kind: JournalSourceKind,
  query: ListJournalSourcesQuery,
  limit: number,
): Promise<JournalSourceCandidate[]> {
  const mainDb = drizzle(db, { schema });
  const def = JOURNAL_SOURCE_DEFINITIONS[kind];

  if (kind === "refund_to_customer" || kind === "refund_from_supplier") {
    // REQ-030 手順4a・4b: 返金(承認済み。得意先へ / 仕入先から)
    const rows = await mainDb
      .select({
        id: schema.refunds.id,
        date: schema.refunds.refundDate,
        amount: schema.refunds.amount,
        sourceType: schema.refunds.sourceType,
        sourceId: schema.refunds.sourceId,
        // REQ-030 手順6: 前受請求・前払の支払の返金か(前受金 / 前渡金の組で仕訳する)
        sourceIsAdvance: sql<number>`CASE WHEN (${schema.refunds.sourceType} = 'BILLING' AND EXISTS (SELECT 1 FROM ${schema.billingHeaders} WHERE ${schema.billingHeaders.id} = ${schema.refunds.sourceId} AND ${schema.billingHeaders.billingType} = 'ADVANCE')) OR (${schema.refunds.sourceType} = 'PAYMENT' AND EXISTS (SELECT 1 FROM ${schema.paymentHeaders} WHERE ${schema.paymentHeaders.id} = ${schema.refunds.sourceId} AND ${schema.paymentHeaders.paymentType} = 'ADVANCE')) THEN 1 ELSE 0 END`,
        partnerId: schema.refunds.partnerId,
        partnerName: schema.partners.name,
      })
      .from(schema.refunds)
      .innerJoin(schema.partners, eq(schema.partners.id, schema.refunds.partnerId))
      .where(
        and(
          eq(schema.refunds.direction, kind === "refund_to_customer" ? "TO_CUSTOMER" : "FROM_SUPPLIER"),
          eq(schema.refunds.approvalStatus, "APPROVED"),
          query.partnerId ? eq(schema.refunds.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.refunds.id),
          ...dateRange(schema.refunds.refundDate, query),
        ),
      )
      .orderBy(asc(schema.refunds.refundDate), asc(schema.refunds.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: r.amount,
      documentType: Number(r.sourceIsAdvance) === 1 ? "ADVANCE" : refundDocumentType(r.sourceType),
      description: refundDescription(r.partnerName, r.sourceType, r.sourceId),
    }));
  }

  if (kind === "cash_disbursement_link") {
    // REQ-030 手順3b: 単体支払の紐づけで作った支払消込(承認済み)のうち、振替の仕訳がまだのもの
    const rows = await mainDb
      .select({
        id: schema.paymentDisbursements.id,
        date: schema.paymentDisbursements.reconciledAt,
        amount: schema.paymentDisbursements.amount,
        cashDisbursementId: schema.paymentDisbursements.cashDisbursementId,
        paymentHeaderId: schema.paymentDisbursements.paymentHeaderId,
        paymentType: schema.paymentHeaders.paymentType,
        partnerId: schema.paymentHeaders.partnerId,
        partnerName: schema.partners.name,
      })
      .from(schema.paymentDisbursements)
      .innerJoin(schema.paymentHeaders, eq(schema.paymentHeaders.id, schema.paymentDisbursements.paymentHeaderId))
      .innerJoin(schema.partners, eq(schema.partners.id, schema.paymentHeaders.partnerId))
      .where(
        and(
          isNotNull(schema.paymentDisbursements.cashDisbursementId),
          sql`${schema.paymentDisbursements.amount} > 0`,
          eq(schema.paymentDisbursements.approvalStatus, "APPROVED"),
          query.partnerId ? eq(schema.paymentHeaders.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.paymentDisbursements.id),
          ...dateRange(schema.paymentDisbursements.reconciledAt, query),
        ),
      )
      .orderBy(asc(schema.paymentDisbursements.reconciledAt), asc(schema.paymentDisbursements.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: r.amount,
      documentType: advanceDocumentType(r.paymentType),
      description: cashDisbursementLinkDescription(r.partnerName, r.cashDisbursementId, r.paymentHeaderId),
    }));
  }

  if (kind === "cash_disbursement") {
    // REQ-030 手順3b: 単体支払は、紐づけの有無にかかわらず支払の時点で仮払金として仕訳する
    const rows = await mainDb
      .select({
        id: schema.cashDisbursements.id,
        date: schema.cashDisbursements.disbursementDate,
        amount: schema.cashDisbursements.amount,
        partnerId: schema.cashDisbursements.partnerId,
        partnerName: schema.partners.name,
      })
      .from(schema.cashDisbursements)
      .innerJoin(schema.partners, eq(schema.partners.id, schema.cashDisbursements.partnerId))
      .where(
        and(
          sql`${schema.cashDisbursements.amount} > 0`,
          eq(schema.cashDisbursements.approvalStatus, "APPROVED"),
          query.partnerId ? eq(schema.cashDisbursements.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.cashDisbursements.id),
          ...dateRange(schema.cashDisbursements.disbursementDate, query),
        ),
      )
      .orderBy(asc(schema.cashDisbursements.disbursementDate), asc(schema.cashDisbursements.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: r.amount,
      description: `仮払 ${r.partnerName} 単体支払[${r.id}]`,
    }));
  }

  // cash_receipt: 単体入金は、紐づけの有無にかかわらず入金の時点で仮受金として仕訳する(REQ-030 手順3。以前は前受金)
  const rows = await mainDb
    .select({
      id: schema.cashReceipts.id,
      date: schema.cashReceipts.receiptDate,
      amount: schema.cashReceipts.amount,
      partnerId: schema.cashReceipts.partnerId,
      partnerName: schema.partners.name,
    })
    .from(schema.cashReceipts)
    .innerJoin(schema.partners, eq(schema.partners.id, schema.cashReceipts.partnerId))
    .where(
      and(
        sql`${schema.cashReceipts.amount} > 0`,
        // REQ-018: 承認済みの単体入金だけ
        eq(schema.cashReceipts.approvalStatus, "APPROVED"),
        query.partnerId ? eq(schema.cashReceipts.partnerId, query.partnerId) : undefined,
        notYetPosted(kind, schema.cashReceipts.id),
        ...dateRange(schema.cashReceipts.receiptDate, query),
      ),
    )
    .orderBy(asc(schema.cashReceipts.receiptDate), asc(schema.cashReceipts.id))
    .limit(limit);
  return rows.map((r) => ({
    kind,
    sourceRefId: r.id,
    eventType: def.eventType,
    date: r.date,
    partnerId: r.partnerId,
    partnerName: r.partnerName,
    amount: r.amount,
    description: `仮受 ${r.partnerName} 単体入金[${r.id}]`,
  }));
}
