import { and, asc, count, eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";
import type { ExtractDocumentType } from "shared/analytics/extract";

// 伝票データの抽出の読み取り。種類ごとに、伝票(ヘッダー)と明細を LEFT JOIN して、条件は SQL で絞る(JS で全件を回さない)。
// 明細の無い伝票も1行で出す(明細の項目は空)。日付の範囲は JST の日付で比べる(売上・受注などの既存の一覧と同じ)。

export interface ExtractFilters {
  from?: string;
  to?: string;
  partnerId?: string;
  itemId?: string;
  status?: string;
}

/** 1行分の取り出し結果(種類によって無い項目は undefined)。見出しの組み立ては service で行う */
export interface ExtractSourceRow {
  documentId: string;
  documentDate?: Date | null;
  partnerId?: string | null;
  partnerName?: string | null;
  status: string;
  title?: string | null;
  documentType?: string | null;
  totalAmount?: number | null;
  taxAmount?: number | null;
  personEmployeeNumber?: string | null;
  inputPersonEmployeeNumber?: string | null;
  memo?: string | null;
  lineSortOrder?: number | null;
  itemId?: string | null;
  itemName?: string | null;
  quantity?: number | null;
  unitCode?: string | null;
  unitPrice?: number | null;
  /** 明細の金額。持たない種類は null(service で 数量 × 単価 を出す) */
  amount?: number | null;
  taxCategoryCode?: string | null;
  lineMemo?: string | null;
  salesInvoiceId?: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD(JST)の0時の時刻(秒)。timestamp 列は秒で保存されている */
function jstStartSeconds(ymd: string): number {
  return Math.floor(new Date(`${ymd}T00:00:00+09:00`).getTime() / 1000);
}

/** 日付の範囲(from 以上・to 以下)の条件。to は翌日の0時より前とする */
function dateConditions(date: AnyColumn, f: ExtractFilters): SQL[] {
  const conditions: SQL[] = [];
  if (f.from) conditions.push(sql`${date} >= ${jstStartSeconds(f.from)}`);
  if (f.to) conditions.push(sql`${date} < ${jstStartSeconds(f.to) + DAY_MS / 1000}`);
  return conditions;
}

/** 伝票(ヘッダー)の共通の条件: 日付・取引先・状態。未指定の条件は undefined(and() で外れる) */
function headerConditions(
  f: ExtractFilters,
  cols: { date: AnyColumn; partnerId: AnyColumn; status: AnyColumn },
): (SQL | undefined)[] {
  return [
    ...dateConditions(cols.date, f),
    f.partnerId ? eq(cols.partnerId, f.partnerId) : undefined,
    f.status ? eq(cols.status, f.status) : undefined,
  ];
}

// ---- 種類ごとの条件(件数と行の両方で使う) ----

function quotesWhere(f: ExtractFilters) {
  return and(
    ...headerConditions(f, { date: schema.quotes.quoteDate, partnerId: schema.quotes.partnerId, status: schema.quotes.status }),
    f.itemId ? eq(schema.quoteItems.itemId, f.itemId) : undefined,
  );
}

function salesOrdersWhere(f: ExtractFilters) {
  return and(
    ...headerConditions(f, { date: schema.salesOrders.orderDate, partnerId: schema.salesOrders.partnerId, status: schema.salesOrders.status }),
    f.itemId ? eq(schema.salesOrderItems.itemId, f.itemId) : undefined,
  );
}

function salesInvoicesWhere(f: ExtractFilters) {
  return and(
    ...headerConditions(f, { date: schema.salesInvoices.invoiceDate, partnerId: schema.salesInvoices.partnerId, status: schema.salesInvoices.status }),
    f.itemId ? eq(schema.salesInvoiceItems.itemId, f.itemId) : undefined,
  );
}

/**
 * 請求は、明細が売上の明細を指す。品目の絞り込みは「その売上に、その品目の明細がある」請求の明細を残す
 * (請求の明細には品目コードが無いため)
 */
function billingWhere(f: ExtractFilters) {
  const itemExists = f.itemId
    ? sql`exists (select 1 from ${schema.salesInvoiceItems} where ${schema.salesInvoiceItems.salesInvoiceId} = ${schema.billingItems.salesInvoiceId} and ${schema.salesInvoiceItems.itemId} = ${f.itemId})`
    : undefined;
  return and(
    ...headerConditions(f, { date: schema.billingHeaders.billingDate, partnerId: schema.billingHeaders.partnerId, status: schema.billingHeaders.status }),
    itemExists,
  );
}

// 購買申請の日付は、日付の列が無いため作成日時(created_at)を使う
function purchaseRequisitionsWhere(f: ExtractFilters) {
  return and(
    ...headerConditions(f, {
      date: schema.purchaseRequests.createdAt,
      partnerId: schema.purchaseRequests.partnerId,
      status: schema.purchaseRequests.status,
    }),
    f.itemId ? eq(schema.purchaseRequestItems.itemId, f.itemId) : undefined,
  );
}

function purchaseOrdersWhere(f: ExtractFilters) {
  return and(
    ...headerConditions(f, { date: schema.orders.orderDate, partnerId: schema.orders.partnerId, status: schema.orders.status }),
    f.itemId ? eq(schema.orderItems.itemId, f.itemId) : undefined,
  );
}

function purchaseRecognitionsWhere(f: ExtractFilters) {
  return and(
    ...headerConditions(f, {
      date: schema.purchaseRecognitions.recognitionDate,
      partnerId: schema.purchaseRecognitions.partnerId,
      status: schema.purchaseRecognitions.status,
    }),
    f.itemId ? eq(schema.purchaseRecognitionItems.itemId, f.itemId) : undefined,
  );
}

/** 条件に合う行の総数(明細の行数)。SQL の count で数える */
export async function countExtractRows(db: AppDb, type: ExtractDocumentType, f: ExtractFilters): Promise<number> {
  const [row] = await countByType(db, type, f);
  return row?.value ?? 0;
}

function countByType(db: AppDb, type: ExtractDocumentType, f: ExtractFilters) {
  switch (type) {
    case "quotes":
      return db.select({ value: count() }).from(schema.quotes)
        .leftJoin(schema.quoteItems, eq(schema.quoteItems.quoteId, schema.quotes.id))
        .where(quotesWhere(f));
    case "sales_orders":
      return db.select({ value: count() }).from(schema.salesOrders)
        .leftJoin(schema.salesOrderItems, eq(schema.salesOrderItems.salesOrderId, schema.salesOrders.id))
        .where(salesOrdersWhere(f));
    case "sales_invoices":
      return db.select({ value: count() }).from(schema.salesInvoices)
        .leftJoin(schema.salesInvoiceItems, eq(schema.salesInvoiceItems.salesInvoiceId, schema.salesInvoices.id))
        .where(salesInvoicesWhere(f));
    case "billing":
      return db.select({ value: count() }).from(schema.billingHeaders)
        .leftJoin(schema.billingItems, eq(schema.billingItems.billingHeaderId, schema.billingHeaders.id))
        .where(billingWhere(f));
    case "purchase_requisitions":
      return db.select({ value: count() }).from(schema.purchaseRequests)
        .leftJoin(schema.purchaseRequestItems, eq(schema.purchaseRequestItems.requestId, schema.purchaseRequests.id))
        .where(purchaseRequisitionsWhere(f));
    case "purchase_orders":
      return db.select({ value: count() }).from(schema.orders)
        .leftJoin(schema.orderItems, eq(schema.orderItems.orderId, schema.orders.id))
        .where(purchaseOrdersWhere(f));
    case "purchase_recognitions":
      return db.select({ value: count() }).from(schema.purchaseRecognitions)
        .leftJoin(schema.purchaseRecognitionItems, eq(schema.purchaseRecognitionItems.purchaseRecognitionId, schema.purchaseRecognitions.id))
        .where(purchaseRecognitionsWhere(f));
  }
}

/**
 * 条件に合う行を取り出す(伝票の日付・伝票番号・明細の順)。limit を省くと全行。
 * 件数の確認は countExtractRows で先に行い、CSV では上限を超える時は取り出さない。
 */
export async function findExtractRows(
  db: AppDb,
  type: ExtractDocumentType,
  f: ExtractFilters,
  limit: number = Number.MAX_SAFE_INTEGER,
): Promise<ExtractSourceRow[]> {
  switch (type) {
    case "quotes":
      return db
        .select({
          documentId: schema.quotes.id,
          documentDate: schema.quotes.quoteDate,
          partnerId: schema.quotes.partnerId,
          partnerName: schema.partners.name,
          status: schema.quotes.status,
          title: schema.quotes.title,
          totalAmount: schema.quotes.totalAmount,
          taxAmount: schema.quotes.taxAmount,
          personEmployeeNumber: schema.quotes.salesPersonEmployeeNumber,
          inputPersonEmployeeNumber: schema.quotes.inputPersonEmployeeNumber,
          memo: schema.quotes.memo,
          lineSortOrder: schema.quoteItems.sortOrder,
          itemId: schema.quoteItems.itemId,
          itemName: sql<string | null>`coalesce(${schema.quoteItems.itemName}, ${schema.items.name})`,
          quantity: schema.quoteItems.quantity,
          unitCode: schema.quoteItems.unitCode,
          unitPrice: schema.quoteItems.unitPrice,
          amount: schema.quoteItems.amount,
          taxCategoryCode: schema.quoteItems.taxCategoryCode,
          lineMemo: schema.quoteItems.memo,
        })
        .from(schema.quotes)
        .leftJoin(schema.quoteItems, eq(schema.quoteItems.quoteId, schema.quotes.id))
        .leftJoin(schema.items, eq(schema.items.id, schema.quoteItems.itemId))
        .leftJoin(schema.partners, eq(schema.partners.id, schema.quotes.partnerId))
        .where(quotesWhere(f))
        .orderBy(asc(schema.quotes.quoteDate), asc(schema.quotes.id), asc(schema.quoteItems.sortOrder))
        .limit(limit);
    case "sales_orders":
      return db
        .select({
          documentId: schema.salesOrders.id,
          documentDate: schema.salesOrders.orderDate,
          partnerId: schema.salesOrders.partnerId,
          partnerName: schema.partners.name,
          status: schema.salesOrders.status,
          title: schema.salesOrders.title,
          totalAmount: schema.salesOrders.totalAmount,
          taxAmount: schema.salesOrders.taxAmount,
          personEmployeeNumber: schema.salesOrders.salesPersonEmployeeNumber,
          inputPersonEmployeeNumber: schema.salesOrders.inputPersonEmployeeNumber,
          memo: schema.salesOrders.memo,
          lineSortOrder: schema.salesOrderItems.sortOrder,
          itemId: schema.salesOrderItems.itemId,
          itemName: sql<string | null>`coalesce(${schema.salesOrderItems.itemName}, ${schema.items.name})`,
          quantity: schema.salesOrderItems.quantity,
          unitCode: schema.salesOrderItems.unitCode,
          unitPrice: schema.salesOrderItems.unitPrice,
          amount: schema.salesOrderItems.amount,
          taxCategoryCode: schema.salesOrderItems.taxCategoryCode,
          lineMemo: schema.salesOrderItems.memo,
        })
        .from(schema.salesOrders)
        .leftJoin(schema.salesOrderItems, eq(schema.salesOrderItems.salesOrderId, schema.salesOrders.id))
        .leftJoin(schema.items, eq(schema.items.id, schema.salesOrderItems.itemId))
        .leftJoin(schema.partners, eq(schema.partners.id, schema.salesOrders.partnerId))
        .where(salesOrdersWhere(f))
        .orderBy(asc(schema.salesOrders.orderDate), asc(schema.salesOrders.id), asc(schema.salesOrderItems.sortOrder))
        .limit(limit);
    case "sales_invoices":
      return db
        .select({
          documentId: schema.salesInvoices.id,
          documentDate: schema.salesInvoices.invoiceDate,
          partnerId: schema.salesInvoices.partnerId,
          partnerName: schema.partners.name,
          status: schema.salesInvoices.status,
          title: schema.salesInvoices.title,
          documentType: schema.salesInvoices.documentType,
          totalAmount: schema.salesInvoices.totalAmount,
          taxAmount: schema.salesInvoices.taxAmount,
          personEmployeeNumber: schema.salesInvoices.salesPersonEmployeeNumber,
          inputPersonEmployeeNumber: schema.salesInvoices.inputPersonEmployeeNumber,
          memo: schema.salesInvoices.memo,
          lineSortOrder: schema.salesInvoiceItems.sortOrder,
          itemId: schema.salesInvoiceItems.itemId,
          itemName: sql<string | null>`coalesce(${schema.salesInvoiceItems.itemName}, ${schema.items.name})`,
          quantity: schema.salesInvoiceItems.quantity,
          unitCode: schema.salesInvoiceItems.unitCode,
          unitPrice: schema.salesInvoiceItems.unitPrice,
          amount: schema.salesInvoiceItems.amount,
          taxCategoryCode: schema.salesInvoiceItems.taxCategoryCode,
          lineMemo: schema.salesInvoiceItems.memo,
        })
        .from(schema.salesInvoices)
        .leftJoin(schema.salesInvoiceItems, eq(schema.salesInvoiceItems.salesInvoiceId, schema.salesInvoices.id))
        .leftJoin(schema.items, eq(schema.items.id, schema.salesInvoiceItems.itemId))
        .leftJoin(schema.partners, eq(schema.partners.id, schema.salesInvoices.partnerId))
        .where(salesInvoicesWhere(f))
        .orderBy(asc(schema.salesInvoices.invoiceDate), asc(schema.salesInvoices.id), asc(schema.salesInvoiceItems.sortOrder))
        .limit(limit);
    case "billing":
      // 請求の明細には品目コード・単位・明細備考が無い(売上の明細を指す)
      return db
        .select({
          documentId: schema.billingHeaders.id,
          documentDate: schema.billingHeaders.billingDate,
          partnerId: schema.billingHeaders.partnerId,
          partnerName: schema.partners.name,
          status: schema.billingHeaders.status,
          title: schema.billingHeaders.title,
          totalAmount: schema.billingHeaders.totalAmount,
          taxAmount: schema.billingHeaders.taxAmount,
          memo: schema.billingHeaders.memo,
          lineSortOrder: schema.billingItems.sortOrder,
          itemName: schema.billingItems.itemName,
          quantity: schema.billingItems.quantity,
          unitPrice: schema.billingItems.unitPrice,
          amount: schema.billingItems.amount,
          taxCategoryCode: schema.billingItems.taxCategoryCode,
          salesInvoiceId: schema.billingItems.salesInvoiceId,
        })
        .from(schema.billingHeaders)
        .leftJoin(schema.billingItems, eq(schema.billingItems.billingHeaderId, schema.billingHeaders.id))
        .leftJoin(schema.partners, eq(schema.partners.id, schema.billingHeaders.partnerId))
        .where(billingWhere(f))
        .orderBy(asc(schema.billingHeaders.billingDate), asc(schema.billingHeaders.id), asc(schema.billingItems.sortOrder))
        .limit(limit);
    case "purchase_requisitions":
      // 購買申請の取引先は任意で、手入力(DIRECT)の時は申請の取引先名を使う
      return db
        .select({
          documentId: schema.purchaseRequests.id,
          documentDate: schema.purchaseRequests.createdAt,
          partnerId: schema.purchaseRequests.partnerId,
          partnerName: sql<string | null>`coalesce(${schema.partners.name}, ${schema.purchaseRequests.partnerName})`,
          status: schema.purchaseRequests.status,
          title: schema.purchaseRequests.title,
          totalAmount: schema.purchaseRequests.totalAmount,
          taxAmount: schema.purchaseRequests.taxAmount,
          personEmployeeNumber: schema.purchaseRequests.applicantId,
          inputPersonEmployeeNumber: schema.purchaseRequests.inputPersonEmployeeNumber,
          memo: schema.purchaseRequests.memo,
          lineSortOrder: schema.purchaseRequestItems.sortOrder,
          itemId: schema.purchaseRequestItems.itemId,
          itemName: sql<string | null>`coalesce(${schema.purchaseRequestItems.itemName}, ${schema.items.name})`,
          quantity: schema.purchaseRequestItems.quantity,
          unitCode: schema.purchaseRequestItems.unitCode,
          unitPrice: schema.purchaseRequestItems.estimatedUnitPrice,
          taxCategoryCode: schema.purchaseRequestItems.taxCategoryCode,
          lineMemo: schema.purchaseRequestItems.memo,
        })
        .from(schema.purchaseRequests)
        .leftJoin(schema.purchaseRequestItems, eq(schema.purchaseRequestItems.requestId, schema.purchaseRequests.id))
        .leftJoin(schema.items, eq(schema.items.id, schema.purchaseRequestItems.itemId))
        .leftJoin(schema.partners, eq(schema.partners.id, schema.purchaseRequests.partnerId))
        .where(purchaseRequisitionsWhere(f))
        .orderBy(asc(schema.purchaseRequests.createdAt), asc(schema.purchaseRequests.id), asc(schema.purchaseRequestItems.sortOrder))
        .limit(limit);
    case "purchase_orders":
      return db
        .select({
          documentId: schema.orders.id,
          documentDate: schema.orders.orderDate,
          partnerId: schema.orders.partnerId,
          partnerName: schema.partners.name,
          status: schema.orders.status,
          title: schema.orders.title,
          totalAmount: schema.orders.totalAmount,
          taxAmount: schema.orders.taxAmount,
          personEmployeeNumber: schema.orders.purchasePersonEmployeeNumber,
          inputPersonEmployeeNumber: schema.orders.inputPersonEmployeeNumber,
          memo: schema.orders.memo,
          lineSortOrder: schema.orderItems.sortOrder,
          itemId: schema.orderItems.itemId,
          itemName: sql<string | null>`coalesce(${schema.orderItems.itemName}, ${schema.items.name})`,
          quantity: schema.orderItems.quantity,
          unitCode: schema.orderItems.unitCode,
          unitPrice: schema.orderItems.unitPrice,
          taxCategoryCode: schema.orderItems.taxCategoryCode,
          lineMemo: schema.orderItems.memo,
        })
        .from(schema.orders)
        .leftJoin(schema.orderItems, eq(schema.orderItems.orderId, schema.orders.id))
        .leftJoin(schema.items, eq(schema.items.id, schema.orderItems.itemId))
        .leftJoin(schema.partners, eq(schema.partners.id, schema.orders.partnerId))
        .where(purchaseOrdersWhere(f))
        .orderBy(asc(schema.orders.orderDate), asc(schema.orders.id), asc(schema.orderItems.sortOrder))
        .limit(limit);
    case "purchase_recognitions":
      return db
        .select({
          documentId: schema.purchaseRecognitions.id,
          documentDate: schema.purchaseRecognitions.recognitionDate,
          partnerId: schema.purchaseRecognitions.partnerId,
          partnerName: schema.partners.name,
          status: schema.purchaseRecognitions.status,
          title: schema.purchaseRecognitions.title,
          documentType: schema.purchaseRecognitions.documentType,
          totalAmount: schema.purchaseRecognitions.totalAmount,
          taxAmount: schema.purchaseRecognitions.taxAmount,
          personEmployeeNumber: schema.purchaseRecognitions.purchasePersonEmployeeNumber,
          inputPersonEmployeeNumber: schema.purchaseRecognitions.inputPersonEmployeeNumber,
          memo: schema.purchaseRecognitions.memo,
          lineSortOrder: schema.purchaseRecognitionItems.sortOrder,
          itemId: schema.purchaseRecognitionItems.itemId,
          itemName: sql<string | null>`coalesce(${schema.purchaseRecognitionItems.itemName}, ${schema.items.name})`,
          quantity: schema.purchaseRecognitionItems.quantity,
          unitCode: schema.purchaseRecognitionItems.unitCode,
          unitPrice: schema.purchaseRecognitionItems.unitPrice,
          amount: schema.purchaseRecognitionItems.amount,
          taxCategoryCode: schema.purchaseRecognitionItems.taxCategoryCode,
          lineMemo: schema.purchaseRecognitionItems.memo,
        })
        .from(schema.purchaseRecognitions)
        .leftJoin(schema.purchaseRecognitionItems, eq(schema.purchaseRecognitionItems.purchaseRecognitionId, schema.purchaseRecognitions.id))
        .leftJoin(schema.items, eq(schema.items.id, schema.purchaseRecognitionItems.itemId))
        .leftJoin(schema.partners, eq(schema.partners.id, schema.purchaseRecognitions.partnerId))
        .where(purchaseRecognitionsWhere(f))
        .orderBy(asc(schema.purchaseRecognitions.recognitionDate), asc(schema.purchaseRecognitions.id), asc(schema.purchaseRecognitionItems.sortOrder))
        .limit(limit);
  }
}
