import { and, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import { BadRequestError } from "../http/http-error";
import { RECONCILIATION_COUNTED_STATUSES } from "../../workflow-engine/reconciliation-statuses";
import { inJsonList } from "../repository/in-json-list";

// REQ-030 手順6・7: 前受請求(受注から作る請求)・前払の支払(発注から作る支払)と、受注・発注の前受済・前払済。
// 前受済・前払済の印(sales_orders.is_prepaid / orders.is_paid)は、前受請求・前払の支払の消込がすべて終わった時に付け、
// 終わっていない状態に戻った時(消込の取消・返金)に外す。日付は数えている入金・支払のうち最後の日

type AppDb = ReturnType<typeof drizzle<typeof schema>>;
// D1 のバインディング・drizzle のどちらでも受け取る(承認の adapter は drizzle を渡す)
const createDb = (d1: D1Database | AppDb): AppDb =>
  typeof (d1 as AppDb).select === "function" ? (d1 as AppDb) : drizzle(d1 as D1Database, { schema });

export const ADVANCE = "ADVANCE";

export async function findAdvanceBillingOfOrder(d1: D1Database, salesOrderId: string) {
  const [row] = await createDb(d1)
    .select()
    .from(schema.billingHeaders)
    .where(and(eq(schema.billingHeaders.salesOrderId, salesOrderId), eq(schema.billingHeaders.billingType, ADVANCE)))
    .limit(1);
  return row ?? null;
}

export async function findAdvancePaymentOfOrder(d1: D1Database, orderId: string) {
  const [row] = await createDb(d1)
    .select()
    .from(schema.paymentHeaders)
    .where(and(eq(schema.paymentHeaders.orderId, orderId), eq(schema.paymentHeaders.paymentType, ADVANCE)))
    .limit(1);
  return row ?? null;
}

/** 前受請求の消込の状況を、元の受注の前受済(isPrepaid / prepaidAt)に反映する。前受請求でなければ何もしない */
export async function syncAdvanceFromBilling(d1: D1Database | AppDb, billingHeaderId: string): Promise<void> {
  const db = createDb(d1);
  const [header] = await db.select().from(schema.billingHeaders).where(eq(schema.billingHeaders.id, billingHeaderId)).limit(1);
  if (!header || header.billingType !== ADVANCE || !header.salesOrderId) return;
  let prepaidAt: Date | null = null;
  if (header.reconciliationStatus === "RECONCILED") {
    const [last] = await db
      .select({ date: schema.paymentReceipts.receivedDate })
      .from(schema.paymentReceipts)
      .where(
        and(
          eq(schema.paymentReceipts.billingHeaderId, billingHeaderId),
          inArray(schema.paymentReceipts.approvalStatus, [...RECONCILIATION_COUNTED_STATUSES]),
        ),
      )
      .orderBy(desc(schema.paymentReceipts.receivedDate))
      .limit(1);
    prepaidAt = last?.date ?? header.billingDate;
  }
  await db
    .update(schema.salesOrders)
    .set({ isPrepaid: prepaidAt !== null, prepaidAt })
    .where(eq(schema.salesOrders.id, header.salesOrderId));
}

/** 前払の支払の消込の状況を、元の発注の前払済(isPaid / paidAt)に反映する。前払の支払でなければ何もしない */
export async function syncAdvanceFromPayment(d1: D1Database | AppDb, paymentHeaderId: string): Promise<void> {
  const db = createDb(d1);
  const [header] = await db.select().from(schema.paymentHeaders).where(eq(schema.paymentHeaders.id, paymentHeaderId)).limit(1);
  if (!header || header.paymentType !== ADVANCE || !header.orderId) return;
  let paidAt: Date | null = null;
  if (header.reconciliationStatus === "RECONCILED") {
    const [last] = await db
      .select({ date: schema.paymentDisbursements.paidDate })
      .from(schema.paymentDisbursements)
      .where(
        and(
          eq(schema.paymentDisbursements.paymentHeaderId, paymentHeaderId),
          inArray(schema.paymentDisbursements.approvalStatus, [...RECONCILIATION_COUNTED_STATUSES]),
        ),
      )
      .orderBy(desc(schema.paymentDisbursements.paidDate))
      .limit(1);
    paidAt = last?.date ?? header.paymentDate;
  }
  await db.update(schema.orders).set({ isPaid: paidAt !== null, paidAt }).where(eq(schema.orders.id, header.orderId));
}

/** 前受の受注で、まだ前受済でなければ 400(出荷指示・出庫・直送完了・売上の作成を止める) */
export async function assertSalesOrderAdvanceSettled(d1: D1Database, salesOrderId: string | null | undefined, action: string) {
  if (!salesOrderId) return;
  const [order] = await createDb(d1)
    .select({ transactionType: schema.salesOrders.transactionType, isPrepaid: schema.salesOrders.isPrepaid })
    .from(schema.salesOrders)
    .where(eq(schema.salesOrders.id, salesOrderId))
    .limit(1);
  if (order?.transactionType === ADVANCE && !order.isPrepaid) {
    throw new BadRequestError(
      `受注[${salesOrderId}]は前受の取引で、まだ入金が済んでいないため${action}できません(前受請求の入金消込を完了してください)`,
    );
  }
}

async function isPurchaseOrderAdvanceUnsettled(d1: D1Database, orderId: string) {
  const [order] = await createDb(d1)
    .select({ transactionType: schema.orders.transactionType, isPaid: schema.orders.isPaid })
    .from(schema.orders)
    .where(eq(schema.orders.id, orderId))
    .limit(1);
  return order?.transactionType === ADVANCE && !order.isPaid;
}

/** 前払の発注で、まだ前払済でなければ 400(仕入の作成を止める) */
export async function assertPurchaseOrderAdvanceSettled(d1: D1Database, orderId: string | null | undefined, action: string) {
  if (!orderId) return;
  if (await isPurchaseOrderAdvanceUnsettled(d1, orderId)) {
    throw new BadRequestError(
      `発注[${orderId}]は前払の取引で、まだ支払が済んでいないため${action}できません(前払の支払の支払消込を完了してください)`,
    );
  }
}

/** 前払の発注で、まだ前払済でなければ注意の文を返す(入荷指示・入庫・直送完了は止めずに知らせる) */
export async function purchaseOrderAdvanceWarning(d1: D1Database, orderId: string | null | undefined): Promise<string | null> {
  if (!orderId) return null;
  return (await isPurchaseOrderAdvanceUnsettled(d1, orderId))
    ? `注意: 発注[${orderId}]は前払の取引で、まだ支払が済んでいません`
    : null;
}

/** 前受請求の消込を取り消す・返金する前に: 元の受注で売上を作っていたら 400(前受金を充当済みのため) */
export async function assertAdvanceBillingNotConsumed(d1: D1Database, billingHeaderId: string, action: string) {
  const db = createDb(d1);
  const [header] = await db
    .select({ billingType: schema.billingHeaders.billingType, salesOrderId: schema.billingHeaders.salesOrderId })
    .from(schema.billingHeaders)
    .where(eq(schema.billingHeaders.id, billingHeaderId))
    .limit(1);
  if (!header || header.billingType !== ADVANCE || !header.salesOrderId) return;
  const [invoice] = await db
    .select({ id: schema.salesInvoices.id })
    .from(schema.salesInvoices)
    .where(eq(schema.salesInvoices.salesOrderId, header.salesOrderId))
    .limit(1);
  if (invoice) {
    throw new BadRequestError(
      `前受請求の元の受注[${header.salesOrderId}]で既に売上[${invoice.id}]を作っているため、${action}できません(先に売上を取り消してください)`,
    );
  }
}

/** 前払の支払の消込を取り消す・返金する前に: 元の発注で仕入を作っていたら 400(前渡金を充当済みのため) */
export async function assertAdvancePaymentNotConsumed(d1: D1Database, paymentHeaderId: string, action: string) {
  const db = createDb(d1);
  const [header] = await db
    .select({ paymentType: schema.paymentHeaders.paymentType, orderId: schema.paymentHeaders.orderId })
    .from(schema.paymentHeaders)
    .where(eq(schema.paymentHeaders.id, paymentHeaderId))
    .limit(1);
  if (!header || header.paymentType !== ADVANCE || !header.orderId) return;
  const [recognition] = await db
    .select({ id: schema.purchaseRecognitions.id })
    .from(schema.purchaseRecognitions)
    .where(eq(schema.purchaseRecognitions.orderId, header.orderId))
    .limit(1);
  if (recognition) {
    throw new BadRequestError(
      `前払の支払の元の発注[${header.orderId}]で既に仕入[${recognition.id}]を作っているため、${action}できません(先に仕入を取り消してください)`,
    );
  }
}

/**
 * 前受請求・前払の支払を作った後は、受注・発注の金額(合計・消費税)と取引区分を変えられない
 * (前受請求書・前払の支払の金額とずれるため)。変える時は先に前受請求・前払の支払を削除する
 */
export function assertAdvanceDocumentUnchanged(params: {
  documentId: string | null;
  label: "前受請求" | "前払の支払";
  old: { totalAmount: number; taxAmount: number; transactionType: string };
  next: { totalAmount: number; taxAmount: number; transactionType: string };
}) {
  if (!params.documentId) return;
  const { old, next } = params;
  if (old.totalAmount !== next.totalAmount || old.taxAmount !== next.taxAmount || old.transactionType !== next.transactionType) {
    throw new BadRequestError(
      `${params.label}[${params.documentId}]を作成済みのため、金額・明細・取引区分は変えられません(変える時は先に${params.label}を削除してください)`,
    );
  }
}

/** CSV の取込用: 売上(SALE)の行が参照する受注をまとめて読み、前受の受注で前受済でないものがあれば 400(D1 の問い合わせは1回) */
export async function assertSalesOrdersAdvanceSettled(d1: D1Database, salesOrderIds: (string | null | undefined)[], action: string) {
  const ids = [...new Set(salesOrderIds.filter((id): id is string => !!id))];
  if (ids.length === 0) return;
  const [unsettled] = await createDb(d1)
    .select({ id: schema.salesOrders.id })
    .from(schema.salesOrders)
    .where(and(inJsonList(schema.salesOrders.id, ids), eq(schema.salesOrders.transactionType, ADVANCE), eq(schema.salesOrders.isPrepaid, false)))
    .limit(1);
  if (unsettled) await assertSalesOrderAdvanceSettled(d1, unsettled.id, action);
}

/** CSV の取込用: 仕入(PURCHASE)の行が参照する発注をまとめて読み、前払の発注で前払済でないものがあれば 400(D1 の問い合わせは1回) */
export async function assertPurchaseOrdersAdvanceSettled(d1: D1Database, orderIds: (string | null | undefined)[], action: string) {
  const ids = [...new Set(orderIds.filter((id): id is string => !!id))];
  if (ids.length === 0) return;
  const [unsettled] = await createDb(d1)
    .select({ id: schema.orders.id })
    .from(schema.orders)
    .where(and(inJsonList(schema.orders.id, ids), eq(schema.orders.transactionType, ADVANCE), eq(schema.orders.isPaid, false)))
    .limit(1);
  if (unsettled) await assertPurchaseOrderAdvanceSettled(d1, unsettled.id, action);
}
