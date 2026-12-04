import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import * as schema from "../../db/schema";
import { JOURNAL_SOURCE_DEFINITIONS, type JournalSourceCandidate, type JournalSourceKind, type ListJournalSourcesQuery } from "./journal-source-kinds";
import { dateRange, notYetPosted } from "./journal-source-posted";
import { adjustmentDescription, adjustmentDocumentType, advanceDocumentType, cashReceiptLinkDescription, disbursementAdjustmentDescription } from "./journal-source-descriptions";

// 未転記の一覧(入金・支払の消込、振替、差額)。一覧の種別ごとの処理は journal-source-list.ts から呼ぶ
export async function listUnpostedPaymentSources(
  db: D1Database,
  kind: JournalSourceKind,
  query: ListJournalSourcesQuery,
  limit: number,
): Promise<JournalSourceCandidate[]> {
  const mainDb = drizzle(db, { schema });
  const def = JOURNAL_SOURCE_DEFINITIONS[kind];

  if (kind === "payment_receipt") {
    // 単体入金の紐づけで作られた入金消込(cash_receipt_id有)は、現金を単体入金の時点で前受金にしているため除外する
    const rows = await mainDb
      .select({
        id: schema.paymentReceipts.id,
        date: schema.paymentReceipts.receivedDate,
        amount: schema.paymentReceipts.amount,
        billingHeaderId: schema.paymentReceipts.billingHeaderId,
        billingType: schema.billingHeaders.billingType,
        partnerId: schema.billingHeaders.partnerId,
        partnerName: schema.partners.name,
      })
      .from(schema.paymentReceipts)
      .innerJoin(schema.billingHeaders, eq(schema.billingHeaders.id, schema.paymentReceipts.billingHeaderId))
      .innerJoin(schema.partners, eq(schema.partners.id, schema.billingHeaders.partnerId))
      .where(
        and(
          isNull(schema.paymentReceipts.cashReceiptId),
          sql`${schema.paymentReceipts.amount} > 0`,
          // REQ-018: 承認済みの入金だけ(承認申請中・差戻しは仕訳にしない)
          eq(schema.paymentReceipts.approvalStatus, "APPROVED"),
          query.partnerId ? eq(schema.billingHeaders.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.paymentReceipts.id),
          ...dateRange(schema.paymentReceipts.receivedDate, query),
        ),
      )
      .orderBy(asc(schema.paymentReceipts.receivedDate), asc(schema.paymentReceipts.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: r.amount,
      documentType: advanceDocumentType(r.billingType),
      description: `入金 ${r.partnerName} 請求[${r.billingHeaderId}]`,
    }));
  }

  if (kind === "payment_disbursement") {
    const rows = await mainDb
      .select({
        id: schema.paymentDisbursements.id,
        date: schema.paymentDisbursements.paidDate,
        amount: schema.paymentDisbursements.amount,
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
          sql`${schema.paymentDisbursements.amount} > 0`,
          // REQ-018: 承認済みの支払だけ
          eq(schema.paymentDisbursements.approvalStatus, "APPROVED"),
          // REQ-030 手順3b: 単体支払の紐づけで作った支払消込は、現金を単体支払の時点で仮払金にしているため除外する
          isNull(schema.paymentDisbursements.cashDisbursementId),
          query.partnerId ? eq(schema.paymentHeaders.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.paymentDisbursements.id),
          ...dateRange(schema.paymentDisbursements.paidDate, query),
        ),
      )
      .orderBy(asc(schema.paymentDisbursements.paidDate), asc(schema.paymentDisbursements.id))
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
      description: `支払 ${r.partnerName} 支払[${r.paymentHeaderId}]`,
    }));
  }

  if (kind === "cash_receipt_link") {
    // 単体入金の紐づけで作った入金消込(承認済み)のうち、振替の仕訳がまだのもの。
    // 古いデータの除外: ADVANCE_RECEIPT(前受金)で仕訳済みの単体入金は、今の作りでは作らない以前の仕訳のため対象にしない(二重に計上しない)
    const rows = await mainDb
      .select({
        id: schema.paymentReceipts.id,
        date: schema.paymentReceipts.reconciledAt,
        amount: schema.paymentReceipts.amount,
        cashReceiptId: schema.paymentReceipts.cashReceiptId,
        billingHeaderId: schema.paymentReceipts.billingHeaderId,
        billingType: schema.billingHeaders.billingType,
        partnerId: schema.billingHeaders.partnerId,
        partnerName: schema.partners.name,
      })
      .from(schema.paymentReceipts)
      .innerJoin(schema.billingHeaders, eq(schema.billingHeaders.id, schema.paymentReceipts.billingHeaderId))
      .innerJoin(schema.partners, eq(schema.partners.id, schema.billingHeaders.partnerId))
      .where(
        and(
          isNotNull(schema.paymentReceipts.cashReceiptId),
          sql`${schema.paymentReceipts.amount} > 0`,
          eq(schema.paymentReceipts.approvalStatus, "APPROVED"),
          query.partnerId ? eq(schema.billingHeaders.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.paymentReceipts.id),
          sql`NOT EXISTS (SELECT 1 FROM ${schema.journalPostingEvents} WHERE ${schema.journalPostingEvents.sourceType} = 'cash_receipt' AND ${schema.journalPostingEvents.sourceRefId} = ${schema.paymentReceipts.cashReceiptId} AND ${schema.journalPostingEvents.eventType} = 'ADVANCE_RECEIPT')`,
          ...dateRange(schema.paymentReceipts.reconciledAt, query),
        ),
      )
      .orderBy(asc(schema.paymentReceipts.reconciledAt), asc(schema.paymentReceipts.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: r.amount,
      documentType: advanceDocumentType(r.billingType),
      description: cashReceiptLinkDescription(r.partnerName, r.cashReceiptId, r.billingHeaderId),
    }));
  }

  if (kind === "payment_receipt_adjustment") {
    // REQ-030 手順4a: 入金の不足を消込に含めた差額(承認済み)
    const rows = await mainDb
      .select({
        id: schema.paymentReceipts.id,
        date: schema.paymentReceipts.receivedDate,
        amount: schema.paymentReceipts.adjustmentAmount,
        reason: schema.paymentReceipts.adjustmentReason,
        billingHeaderId: schema.paymentReceipts.billingHeaderId,
        billingType: schema.billingHeaders.billingType,
        partnerId: schema.billingHeaders.partnerId,
        partnerName: schema.partners.name,
      })
      .from(schema.paymentReceipts)
      .innerJoin(schema.billingHeaders, eq(schema.billingHeaders.id, schema.paymentReceipts.billingHeaderId))
      .innerJoin(schema.partners, eq(schema.partners.id, schema.billingHeaders.partnerId))
      .where(
        and(
          sql`${schema.paymentReceipts.adjustmentAmount} > 0`,
          eq(schema.paymentReceipts.approvalStatus, "APPROVED"),
          query.partnerId ? eq(schema.billingHeaders.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.paymentReceipts.id),
          ...dateRange(schema.paymentReceipts.receivedDate, query),
        ),
      )
      .orderBy(asc(schema.paymentReceipts.receivedDate), asc(schema.paymentReceipts.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: r.amount,
      documentType: adjustmentDocumentType(r.billingType, r.reason),
      description: adjustmentDescription(r.partnerName, r.reason, r.billingHeaderId),
    }));
  }

  if (kind === "payment_disbursement_adjustment") {
    // REQ-030 手順4b: 支払の不足を消込に含めた差額(承認済み)
    const rows = await mainDb
      .select({
        id: schema.paymentDisbursements.id,
        date: schema.paymentDisbursements.paidDate,
        amount: schema.paymentDisbursements.adjustmentAmount,
        reason: schema.paymentDisbursements.adjustmentReason,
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
          sql`${schema.paymentDisbursements.adjustmentAmount} > 0`,
          eq(schema.paymentDisbursements.approvalStatus, "APPROVED"),
          query.partnerId ? eq(schema.paymentHeaders.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.paymentDisbursements.id),
          ...dateRange(schema.paymentDisbursements.paidDate, query),
        ),
      )
      .orderBy(asc(schema.paymentDisbursements.paidDate), asc(schema.paymentDisbursements.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: r.amount,
      documentType: adjustmentDocumentType(r.paymentType, r.reason),
      description: disbursementAdjustmentDescription(r.partnerName, r.reason, r.paymentHeaderId),
    }));
  }
  throw new Error(`想定外の伝票種別です: ${kind}`);
}
