import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, gte, isNotNull, isNull, lt, sql, type SQL } from "drizzle-orm";
import * as schema from "../../db/schema";
import { postJournalBatch, type PostJournalBatchInput, type PostJournalBatchResult } from "./post-journal-batch";
import { buildTaxIncludedJournalLines, buildTwoLineJournalLines, resolveProjectName, type TwoLineEventType } from "./build-journal-lines";
import { getTaxRoundingMode } from "../tax/get-tax-rounding-mode";
import type { AppDb } from "../db/create-db";

// 伝票を選んで仕訳を作る機能(V-4)の、伝票種別ごとの「未転記の一覧」と「1件を仕訳にする」処理。
// 仕訳になっているかは、主DBのjournal_posting_events(元伝票の種別+ID+会計事象)の有無で判定する
// (転記に失敗したFAILEDの行も「起票済み」として扱い、再転記は従来の「再転記」操作で行う)。
//
// 6種の会計事象(前払・前受・売上・仕入・入金・支払)を、次の伝票から作る:
//   前払=発注(支払済み) / 前受=受注(前受済み)・単体入金 / 売上=売上 / 仕入=仕入 / 入金=入金消込 / 支払=支払消込
// 借方1行・貸方1行の種別はこのファイルで完結する。売上・仕入(品目連動・複数明細)は、明細を集める処理が
// 各業務のサービスにあるため、一覧だけをここで持ち、仕訳の作成はroutes/admin/journal-sources/document-posting.tsが行う。

export const JOURNAL_SOURCE_KINDS = [
  "purchase_order",
  "sales_order",
  "sales_invoice",
  "purchase_recognition",
  "payment_receipt",
  "payment_disbursement",
  "cash_receipt",
  // REQ-030 手順3: 単体入金を請求へ紐づけた時の振替(仮受金 / 売掛金)。紐づけた時に自動で起こし、起こせなかった時だけここから作る
  "cash_receipt_link",
  // REQ-030 手順3b: 単体支払(仮払金 / 現金預金)と、支払へ紐づけた時の振替(買掛金 / 仮払金)
  "cash_disbursement",
  "cash_disbursement_link",
  // REQ-030 手順4a: 入金の差額(理由ごとの勘定 / 売掛金)と、返金(得意先へ)
  "payment_receipt_adjustment",
  "refund_to_customer",
  // REQ-030 手順4b: 支払の差額(買掛金 / 理由ごとの勘定)と、返金(仕入先から)
  "payment_disbursement_adjustment",
  "refund_from_supplier",
] as const;
export type JournalSourceKind = (typeof JOURNAL_SOURCE_KINDS)[number];

// 種別ごとの、journal_posting_eventsのsourceType・会計事象・表示名
export const JOURNAL_SOURCE_DEFINITIONS: Record<
  JournalSourceKind,
  {
    sourceType: string;
    eventType:
      | "PREPAYMENT"
      | "ADVANCE_RECEIPT"
      | "SALES"
      | "PURCHASE"
      | "RECEIPT"
      | "DISBURSEMENT"
      | "TEMPORARY_RECEIPT"
      | "TEMPORARY_RECEIPT_CLEARING"
      | "TEMPORARY_PAYMENT"
      | "TEMPORARY_PAYMENT_CLEARING"
      | "RECEIPT_ADJUSTMENT"
      | "REFUND_TO_CUSTOMER"
      | "DISBURSEMENT_ADJUSTMENT"
      | "REFUND_FROM_SUPPLIER";
    label: string;
  }
> = {
  purchase_order: { sourceType: "purchase_order", eventType: "PREPAYMENT", label: "前払(発注)" },
  sales_order: { sourceType: "sales_order", eventType: "ADVANCE_RECEIPT", label: "前受(受注)" },
  sales_invoice: { sourceType: "sales_invoice", eventType: "SALES", label: "売上" },
  purchase_recognition: { sourceType: "purchase_recognition", eventType: "PURCHASE", label: "仕入" },
  payment_receipt: { sourceType: "payment_receipt", eventType: "RECEIPT", label: "入金(入金消込)" },
  payment_disbursement: { sourceType: "payment_disbursement", eventType: "DISBURSEMENT", label: "支払(支払消込)" },
  // REQ-030 手順3: 単体入金は仮受金で計上する(以前は前受金。既に前受金で作った仕訳はそのまま)
  cash_receipt: { sourceType: "cash_receipt", eventType: "TEMPORARY_RECEIPT", label: "仮受(単体入金)" },
  cash_receipt_link: {
    sourceType: "cash_receipt_link",
    eventType: "TEMPORARY_RECEIPT_CLEARING",
    label: "仮受の振替(単体入金の紐づけ)",
  },
  cash_disbursement: { sourceType: "cash_disbursement", eventType: "TEMPORARY_PAYMENT", label: "仮払(単体支払)" },
  payment_receipt_adjustment: {
    sourceType: "payment_receipt_adjustment",
    eventType: "RECEIPT_ADJUSTMENT",
    label: "入金の差額",
  },
  refund_to_customer: { sourceType: "refund", eventType: "REFUND_TO_CUSTOMER", label: "返金(得意先へ)" },
  payment_disbursement_adjustment: {
    sourceType: "payment_disbursement_adjustment",
    eventType: "DISBURSEMENT_ADJUSTMENT",
    label: "支払の差額",
  },
  refund_from_supplier: { sourceType: "refund", eventType: "REFUND_FROM_SUPPLIER", label: "返金(仕入先から)" },
  cash_disbursement_link: {
    sourceType: "cash_disbursement_link",
    eventType: "TEMPORARY_PAYMENT_CLEARING",
    label: "仮払の振替(単体支払の紐づけ)",
  },
};

export interface JournalSourceCandidate {
  kind: JournalSourceKind;
  sourceRefId: string;
  eventType: string;
  date: Date;
  partnerId: string | null;
  partnerName: string | null;
  amount: number;
  description: string;
  // 売上・仕入のみ。伝票の区分(SALE/RETURN/DISCOUNT/CORRECTION、PURCHASE/…)
  documentType?: string;
}

export interface ListJournalSourcesQuery {
  startDate?: string; // 日付(この日以降)
  endDate?: string; // 日付(この日まで)
  partnerId?: string;
  limit?: number;
}

// 売上・仕入の区分の表示名(仕訳の摘要にも使う)
export const SALES_DOCUMENT_LABEL: Record<string, string> = {
  SALE: "売上",
  RETURN: "返品",
  DISCOUNT: "値引",
  CORRECTION: "赤伝(訂正)",
};
export const PURCHASE_DOCUMENT_LABEL: Record<string, string> = {
  PURCHASE: "仕入",
  RETURN: "返品",
  DISCOUNT: "値引",
  CORRECTION: "赤伝(訂正)",
};

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

function dateRange(column: Parameters<typeof gte>[0], query: ListJournalSourcesQuery): SQL[] {
  const conditions: SQL[] = [];
  if (query.startDate) conditions.push(gte(column, new Date(query.startDate)));
  if (query.endDate) {
    // 「まで」は当日を含める
    const end = new Date(query.endDate);
    end.setUTCDate(end.getUTCDate() + 1);
    conditions.push(lt(column, end));
  }
  return conditions;
}

// この伝票の仕訳(起票イベント)がまだ無い、という条件
function notYetPosted(kind: JournalSourceKind, idColumn: Parameters<typeof eq>[0]): SQL {
  const def = JOURNAL_SOURCE_DEFINITIONS[kind];
  // REQ-030 手順3: 単体入金は、以前の前受金(ADVANCE_RECEIPT)で仕訳済みのものも仕訳済みとして扱う(会計事象を問わない)
  if (kind === "cash_receipt") {
    return sql`NOT EXISTS (SELECT 1 FROM ${schema.journalPostingEvents} WHERE ${schema.journalPostingEvents.sourceType} = ${def.sourceType} AND ${schema.journalPostingEvents.sourceRefId} = ${idColumn})`;
  }
  return sql`NOT EXISTS (SELECT 1 FROM ${schema.journalPostingEvents} WHERE ${schema.journalPostingEvents.sourceType} = ${def.sourceType} AND ${schema.journalPostingEvents.sourceRefId} = ${idColumn} AND ${schema.journalPostingEvents.eventType} = ${def.eventType})`;
}

/**
 * REQ-030 手順2: 伝票が既に仕訳になっているか(起票イベントがあるか。FAILED も起票済みとして扱う)。
 * 仕訳にした入金消込・支払消込は取り消せない(先に仕訳を反対仕訳で戻す)ため、取消の前に確かめる
 */
export async function isJournalSourcePosted(db: AppDb, kind: JournalSourceKind, sourceRefId: string): Promise<boolean> {
  const def = JOURNAL_SOURCE_DEFINITIONS[kind];
  const rows = await db
    .select({ id: schema.journalPostingEvents.id })
    .from(schema.journalPostingEvents)
    .where(
      and(
        eq(schema.journalPostingEvents.sourceType, def.sourceType),
        eq(schema.journalPostingEvents.sourceRefId, sourceRefId),
        // 単体入金は会計事象を問わない(notYetPosted と同じ)
        kind === "cash_receipt" ? undefined : eq(schema.journalPostingEvents.eventType, def.eventType),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function listUnpostedJournalSources(
  db: D1Database,
  kind: JournalSourceKind,
  query: ListJournalSourcesQuery,
): Promise<JournalSourceCandidate[]> {
  const mainDb = drizzle(db, { schema });
  const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const def = JOURNAL_SOURCE_DEFINITIONS[kind];

  if (kind === "purchase_order") {
    const rows = await mainDb
      .select({
        id: schema.orders.id,
        date: schema.orders.paidAt,
        orderDate: schema.orders.orderDate,
        amount: schema.orders.totalAmount,
        partnerId: schema.orders.partnerId,
        partnerName: schema.partners.name,
      })
      .from(schema.orders)
      .leftJoin(schema.partners, eq(schema.partners.id, schema.orders.partnerId))
      .where(
        and(
          eq(schema.orders.isPaid, true),
          sql`${schema.orders.totalAmount} > 0`,
          // REQ-030 手順6: 前払の支払で支払った発注は、支払消込の仕訳(前渡金 / 現金預金)で計上するため対象にしない(二重計上の防止)
          sql`NOT EXISTS (SELECT 1 FROM ${schema.paymentHeaders} WHERE ${schema.paymentHeaders.orderId} = ${schema.orders.id} AND ${schema.paymentHeaders.paymentType} = 'ADVANCE')`,
          query.partnerId ? eq(schema.orders.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.orders.id),
          ...dateRange(schema.orders.orderDate, query),
        ),
      )
      .orderBy(asc(schema.orders.orderDate), asc(schema.orders.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date ?? r.orderDate,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: r.amount,
      description: `発注[${r.id}]の前払`,
    }));
  }

  if (kind === "sales_order") {
    const rows = await mainDb
      .select({
        id: schema.salesOrders.id,
        date: schema.salesOrders.prepaidAt,
        orderDate: schema.salesOrders.orderDate,
        amount: schema.salesOrders.totalAmount,
        partnerId: schema.salesOrders.partnerId,
        partnerName: schema.partners.name,
      })
      .from(schema.salesOrders)
      .innerJoin(schema.partners, eq(schema.partners.id, schema.salesOrders.partnerId))
      .where(
        and(
          eq(schema.salesOrders.isPrepaid, true),
          sql`${schema.salesOrders.totalAmount} > 0`,
          // REQ-030 手順6: 前受請求で入金を受けた受注は、入金消込の仕訳(現金預金 / 前受金)で計上するため対象にしない(二重計上の防止)
          sql`NOT EXISTS (SELECT 1 FROM ${schema.billingHeaders} WHERE ${schema.billingHeaders.salesOrderId} = ${schema.salesOrders.id} AND ${schema.billingHeaders.billingType} = 'ADVANCE')`,
          query.partnerId ? eq(schema.salesOrders.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.salesOrders.id),
          ...dateRange(schema.salesOrders.orderDate, query),
        ),
      )
      .orderBy(asc(schema.salesOrders.orderDate), asc(schema.salesOrders.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date ?? r.orderDate,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: r.amount,
      description: `受注[${r.id}]の前受`,
    }));
  }

  if (kind === "sales_invoice") {
    // 承認済みの売上・返品・値引・赤伝(訂正)。金額は税込
    const rows = await mainDb
      .select({
        id: schema.salesInvoices.id,
        date: schema.salesInvoices.invoiceDate,
        // BUG-047: totalAmount は税込(消費税を足すと二重になる)
        amount: schema.salesInvoices.totalAmount,
        documentType: schema.salesInvoices.documentType,
        partnerId: schema.salesInvoices.partnerId,
        partnerName: schema.partners.name,
      })
      .from(schema.salesInvoices)
      .innerJoin(schema.partners, eq(schema.partners.id, schema.salesInvoices.partnerId))
      .where(
        and(
          eq(schema.salesInvoices.status, "APPROVED"),
          query.partnerId ? eq(schema.salesInvoices.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.salesInvoices.id),
          ...dateRange(schema.salesInvoices.invoiceDate, query),
        ),
      )
      .orderBy(asc(schema.salesInvoices.invoiceDate), asc(schema.salesInvoices.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: Number(r.amount),
      documentType: r.documentType,
      description: `${SALES_DOCUMENT_LABEL[r.documentType] ?? "売上"}[${r.id}]`,
    }));
  }

  if (kind === "purchase_recognition") {
    const rows = await mainDb
      .select({
        id: schema.purchaseRecognitions.id,
        date: schema.purchaseRecognitions.recognitionDate,
        // BUG-047: totalAmount は税込(消費税を足すと二重になる)
        amount: schema.purchaseRecognitions.totalAmount,
        documentType: schema.purchaseRecognitions.documentType,
        partnerId: schema.purchaseRecognitions.partnerId,
        partnerName: schema.partners.name,
      })
      .from(schema.purchaseRecognitions)
      .innerJoin(schema.partners, eq(schema.partners.id, schema.purchaseRecognitions.partnerId))
      .where(
        and(
          eq(schema.purchaseRecognitions.status, "APPROVED"),
          query.partnerId ? eq(schema.purchaseRecognitions.partnerId, query.partnerId) : undefined,
          notYetPosted(kind, schema.purchaseRecognitions.id),
          ...dateRange(schema.purchaseRecognitions.recognitionDate, query),
        ),
      )
      .orderBy(asc(schema.purchaseRecognitions.recognitionDate), asc(schema.purchaseRecognitions.id))
      .limit(limit);
    return rows.map((r) => ({
      kind,
      sourceRefId: r.id,
      eventType: def.eventType,
      date: r.date,
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      amount: Number(r.amount),
      documentType: r.documentType,
      description: `${PURCHASE_DOCUMENT_LABEL[r.documentType] ?? "仕入"}[${r.id}]`,
    }));
  }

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
    // 以前の前受金(ADVANCE_RECEIPT)で仕訳した単体入金は、売上の仕訳で充当する以前の作りのため対象にしない(二重に計上しない)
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

function cashReceiptLinkDescription(partnerName: string, cashReceiptId: string | null, billingHeaderId: string) {
  return `仮受の振替 ${partnerName} 単体入金[${cashReceiptId ?? ""}] → 請求[${billingHeaderId}]`;
}

const ADJUSTMENT_REASON_LABEL: Record<string, string> = { FEE: "振込手数料", DISCOUNT: "値引", OTHER: "その他" };

function adjustmentDescription(partnerName: string, reason: string | null, billingHeaderId: string) {
  return `入金の差額(${ADJUSTMENT_REASON_LABEL[reason ?? "OTHER"] ?? reason}) ${partnerName} 請求[${billingHeaderId}]`;
}

// 返金の元の伝票 → 仕訳ルールの組の区分(単体入金・単体支払=仮受金・仮払金、請求=売掛金、支払=買掛金)
// REQ-030 手順6: 前受請求・前払の支払の入金・支払・紐づけは、組の区分 ADVANCE(前受金 / 前渡金)で仕訳する
function advanceDocumentType(type: string | null | undefined): string {
  return type === "ADVANCE" ? "ADVANCE" : "DEFAULT";
}

// REQ-030 手順6: 前受請求・前払の支払の差額は ADVANCE_理由 の組(前受金 / 前渡金の側で計上する)
function adjustmentDocumentType(type: string | null | undefined, reason: string | null | undefined): string {
  const base = reason ?? "OTHER";
  return type === "ADVANCE" ? `ADVANCE_${base}` : base;
}

function refundDocumentType(sourceType: string): string {
  if (sourceType === "CASH_RECEIPT" || sourceType === "CASH_DISBURSEMENT") return "TEMPORARY";
  return sourceType === "PAYMENT" ? "PAYABLE" : "RECEIVABLE";
}

const REFUND_SOURCE_LABEL: Record<string, string> = {
  CASH_RECEIPT: "単体入金",
  BILLING: "請求",
  CASH_DISBURSEMENT: "単体支払",
  PAYMENT: "支払",
};

function refundDescription(partnerName: string, sourceType: string, sourceId: string) {
  return `返金 ${partnerName} ${REFUND_SOURCE_LABEL[sourceType] ?? sourceType}[${sourceId}]`;
}

function disbursementAdjustmentDescription(partnerName: string, reason: string | null, paymentHeaderId: string) {
  return `支払の差額(${ADJUSTMENT_REASON_LABEL[reason ?? "OTHER"] ?? reason}) ${partnerName} 支払[${paymentHeaderId}]`;
}

function cashDisbursementLinkDescription(partnerName: string, cashDisbursementId: string | null, paymentHeaderId: string) {
  return `仮払の振替 ${partnerName} 単体支払[${cashDisbursementId ?? ""}] → 支払[${paymentHeaderId}]`;
}

export type PostJournalSourceResult =
  | { ok: true; result: PostJournalBatchResult }
  | { ok: false; status: 400 | 404; message: string };

// 仕訳にする前の内容(保存はしない)。仕訳の確認(プレビュー)と作成の両方で使う
export type JournalDraft = Omit<PostJournalBatchInput, "db" | "dbJournal" | "performedById">;

export type PrepareJournalSourceResult =
  | { ok: true; draft: JournalDraft }
  | { ok: false; status: 400 | 404; message: string };

// 選んだ1件の伝票(借方1行・貸方1行の種別)の仕訳の内容を組み立てる
export async function prepareJournalFromSource(input: {
  db: D1Database;
  kind: JournalSourceKind;
  sourceRefId: string;
  // REQ-030 手順4a: 入金の差額の消費税の端数処理に使う(省略時は切り捨て)
  companySettings?: KVNamespace;
}): Promise<PrepareJournalSourceResult> {
  if (input.kind === "sales_invoice" || input.kind === "purchase_recognition") {
    // 品目連動(明細が複数)の仕訳は、明細を集める業務のサービスを使うroutes層で作る
    throw new Error(`${input.kind}の仕訳はdocument-posting.tsで作成します`);
  }
  const candidates = await findSourceForPosting(input.db, input.kind, input.sourceRefId);
  if (!candidates) return { ok: false, status: 404, message: "対象の伝票が見つかりません" };
  if (candidates.amount <= 0) return { ok: false, status: 400, message: "金額が0円以下のため仕訳にできません" };
  if (candidates.excludedReason) return { ok: false, status: 400, message: candidates.excludedReason };

  const def = JOURNAL_SOURCE_DEFINITIONS[input.kind];
  // ここに来るのは借方1行・貸方1行の種別だけ(売上・仕入は上で除外済み)。入金の差額は税込から消費税を分ける
  const built =
    input.kind === "payment_receipt_adjustment" || input.kind === "payment_disbursement_adjustment"
      ? await buildTaxIncludedJournalLines(
          input.db,
          input.kind === "payment_receipt_adjustment" ? "RECEIPT_ADJUSTMENT" : "DISBURSEMENT_ADJUSTMENT",
          candidates.documentType ?? "OTHER",
          candidates.amount,
          input.companySettings ? await getTaxRoundingMode(input.companySettings) : "floor",
        )
      : await buildTwoLineJournalLines(
          input.db,
          def.eventType as TwoLineEventType,
          candidates.amount,
          candidates.documentType ?? "DEFAULT",
        );
  if (!built.ok) return { ok: false, status: 400, message: built.reason };

  return {
    ok: true,
    draft: {
      sourceType: def.sourceType,
      sourceRefId: input.sourceRefId,
      eventType: def.eventType,
      entryDate: candidates.date,
      description: candidates.description,
      lines: built.lines,
      projectId: candidates.projectId ?? null,
      projectName: await resolveProjectName(input.db, candidates.projectId),
    },
  };
}

// 選んだ1件の伝票を仕訳にする(1リクエスト=1件。無料プランのD1のクエリ数に収めるため、複数選択はフロントが順に呼ぶ)
export async function postJournalFromSource(input: {
  db: D1Database;
  dbJournal: D1Database;
  kind: JournalSourceKind;
  sourceRefId: string;
  performedById: string;
  companySettings?: KVNamespace;
}): Promise<PostJournalSourceResult> {
  const prepared = await prepareJournalFromSource(input);
  if (!prepared.ok) return prepared;
  const result = await postJournalBatch({
    ...prepared.draft,
    db: input.db,
    dbJournal: input.dbJournal,
    performedById: input.performedById,
  });
  return { ok: true, result };
}

async function findSourceForPosting(
  db: D1Database,
  kind: JournalSourceKind,
  id: string,
): Promise<{
  date: Date;
  amount: number;
  description: string;
  projectId?: string | null;
  excludedReason?: string;
  // REQ-030 手順4a: 仕訳ルールの組の区分(入金の差額の理由、返金の元の伝票)
  documentType?: string;
} | null> {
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

// REQ-018: 承認されていない入金・支払は仕訳にしない
function notApprovedReason(approvalStatus: string, label: string): string | undefined {
  if (approvalStatus === "APPROVED") return undefined;
  return approvalStatus === "PENDING"
    ? `この${label}は承認申請中のため仕訳にできません(承認されると仕訳にできます)`
    : `この${label}は差し戻されたため仕訳にできません`;
}
