import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, sql } from "drizzle-orm";
import * as schema from "../../db/schema";
import { JOURNAL_SOURCE_DEFINITIONS, PURCHASE_DOCUMENT_LABEL, SALES_DOCUMENT_LABEL, type JournalSourceCandidate, type JournalSourceKind, type ListJournalSourcesQuery } from "./journal-source-kinds";
import { dateRange, notYetPosted } from "./journal-source-posted";

// 未転記の一覧(伝票の種別: 発注・受注・売上・仕入)。一覧の種別ごとの処理は journal-source-list.ts から呼ぶ
export async function listUnpostedDocumentSources(
  db: D1Database,
  kind: JournalSourceKind,
  query: ListJournalSourcesQuery,
  limit: number,
): Promise<JournalSourceCandidate[]> {
  const mainDb = drizzle(db, { schema });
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
  throw new Error(`想定外の伝票種別です: ${kind}`);
}
