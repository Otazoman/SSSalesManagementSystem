import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import * as journalSchema from "../../db/journal-schema";
import type { Env } from "../../types/env";
import { BadRequestError } from "../http/http-error";
import { fetchInChunks } from "../repository/chunked-fetch";

/**
 * TSK-018: 伝票は物理削除する(論理削除の列は設けない。ユーザー決定 2026-11-28)。削除の前に、次を確かめて理由付きの 400 で止める。
 * - 後の伝票とつながっている伝票(以前は DB の外部キーの制約で止まり、利用者には「内部サーバーエラー」(500)と出ていた)
 * - 仕訳を作った売上・仕入(仕訳は別の DB のため DB の制約では止まらず、消した伝票の仕訳だけが残っていた)。直す時は赤伝(訂正)を使う
 * 受注は以前から sales-order-crud.service.ts で同じように止めている。
 * 下書きの直接削除・承認機能が無効の時の削除・削除の承認の確定の、どの経路でも確かめる(各サービスの perform…Deletion から呼ぶ)
 */
type GuardEnv = Pick<Env, "DB" | "DB_JOURNAL">;

const listIds = (ids: string[]) => {
  const unique = [...new Set(ids)];
  return `${unique.slice(0, 3).join(", ")}${unique.length > 3 ? ` ほか${unique.length - 3}件` : ""}`;
};

function blockIfAny(ids: Array<string | null>, message: (list: string) => string): void {
  const present = ids.filter((id): id is string => !!id);
  if (present.length > 0) throw new BadRequestError(message(listIds(present)));
}

async function journalBatchesOf(env: GuardEnv, sourceType: string, sourceRefId: string) {
  const jdb = drizzle(env.DB_JOURNAL, { schema: journalSchema });
  return jdb
    .select({ id: journalSchema.journalBatches.id })
    .from(journalSchema.journalBatches)
    .where(and(eq(journalSchema.journalBatches.sourceType, sourceType), eq(journalSchema.journalBatches.sourceRefId, sourceRefId)));
}

/** 見積: 受注の元になっていれば削除できない */
export async function assertQuoteDeletable(env: GuardEnv, quoteId: string): Promise<void> {
  const db = drizzle(env.DB, { schema });
  const itemIds = (await db.select({ id: schema.quoteItems.id }).from(schema.quoteItems).where(eq(schema.quoteItems.quoteId, quoteId))).map((r) => r.id);
  const byHeader = await db
    .select({ id: schema.salesOrders.id })
    .from(schema.salesOrders)
    .where(eq(schema.salesOrders.sourceQuoteId, quoteId));
  const byItem = await fetchInChunks(itemIds, (chunk) =>
    db
      .select({ id: schema.salesOrderItems.salesOrderId })
      .from(schema.salesOrderItems)
      .where(inArray(schema.salesOrderItems.sourceQuoteItemId, chunk)),
  );
  blockIfAny([...byHeader, ...byItem].map((r) => r.id), (list) => `この見積から受注が作られているため削除できません(受注: ${list})`);
}

/** 売上: 請求・単体入金の充当・返品/値引/赤伝の元になっている、または仕訳を作っていれば削除できない */
export async function assertSalesInvoiceDeletable(env: GuardEnv, invoiceId: string): Promise<void> {
  const db = drizzle(env.DB, { schema });
  const billings = await db
    .select({ id: schema.billingItems.billingHeaderId })
    .from(schema.billingItems)
    .where(eq(schema.billingItems.salesInvoiceId, invoiceId));
  blockIfAny(billings.map((r) => r.id), (list) => `この売上は請求に含まれているため削除できません(請求: ${list})。先に請求から外してください`);

  const advances = await db
    .select({ id: schema.cashReceiptAdvanceApplications.cashReceiptId })
    .from(schema.cashReceiptAdvanceApplications)
    .where(eq(schema.cashReceiptAdvanceApplications.salesInvoiceId, invoiceId));
  blockIfAny(advances.map((r) => r.id), (list) => `この売上には単体入金(前受金)が充当されているため削除できません(入金: ${list})`);

  const derived = await db
    .select({ id: schema.salesInvoices.id })
    .from(schema.salesInvoices)
    .where(eq(schema.salesInvoices.originalInvoiceId, invoiceId));
  blockIfAny(derived.map((r) => r.id), (list) => `この売上を元にした返品・値引・赤伝があるため削除できません(売上: ${list})`);

  const journals = await journalBatchesOf(env, "sales_invoice", invoiceId);
  blockIfAny(journals.map((r) => r.id), () => "この売上は仕訳を作成済みのため削除できません。訂正する場合は、赤伝(訂正)の売上を登録してください");
}

/** 購買申請: 発注の元になっていれば削除できない */
export async function assertPurchaseRequisitionDeletable(env: GuardEnv, requestId: string): Promise<void> {
  const db = drizzle(env.DB, { schema });
  const itemIds = (
    await db.select({ id: schema.purchaseRequestItems.id }).from(schema.purchaseRequestItems).where(eq(schema.purchaseRequestItems.requestId, requestId))
  ).map((r) => r.id);
  const byHeader = await db.select({ id: schema.orders.id }).from(schema.orders).where(eq(schema.orders.requestId, requestId));
  const byItem = await fetchInChunks(itemIds, (chunk) =>
    db.select({ id: schema.orderItems.orderId }).from(schema.orderItems).where(inArray(schema.orderItems.purchaseRequestItemId, chunk)),
  );
  blockIfAny(
    [...byHeader.map((r) => r.id), ...byItem.map((r) => r.id)],
    (list) => `この購買申請から発注が作られているため削除できません(発注: ${list})`,
  );
}

/** 発注: 仕入・入庫・入荷指示の元になっていれば削除できない */
export async function assertPurchaseOrderDeletable(env: GuardEnv, orderId: string): Promise<void> {
  const db = drizzle(env.DB, { schema });
  const itemIds = (await db.select({ id: schema.orderItems.id }).from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId))).map((r) => r.id);

  const recognitions = [
    ...(await db.select({ id: schema.purchaseRecognitions.id }).from(schema.purchaseRecognitions).where(eq(schema.purchaseRecognitions.orderId, orderId))),
    ...(await fetchInChunks(itemIds, (chunk) =>
      db
        .select({ id: schema.purchaseRecognitionItems.purchaseRecognitionId })
        .from(schema.purchaseRecognitionItems)
        .where(inArray(schema.purchaseRecognitionItems.sourceOrderItemId, chunk)),
    )),
  ];
  blockIfAny(recognitions.map((r) => r.id), (list) => `この発注は仕入に計上されているため削除できません(仕入: ${list})`);

  const receipts = [
    ...(await db.select({ id: schema.itemReceiptHeaders.id }).from(schema.itemReceiptHeaders).where(eq(schema.itemReceiptHeaders.orderId, orderId))),
    ...(await fetchInChunks(itemIds, (chunk) =>
      db
        .select({ id: schema.itemReceiptItems.receiptHeaderId })
        .from(schema.itemReceiptItems)
        .where(inArray(schema.itemReceiptItems.orderItemId, chunk)),
    )),
  ];
  blockIfAny(receipts.map((r) => r.id), (list) => `この発注は入庫されているため削除できません(入庫: ${list})`);

  const instructions = [
    ...(await db
      .select({ id: schema.itemReceiptInstructions.id })
      .from(schema.itemReceiptInstructions)
      .where(eq(schema.itemReceiptInstructions.orderId, orderId))),
    ...(await fetchInChunks(itemIds, (chunk) =>
      db
        .select({ id: schema.itemReceiptInstructionItems.instructionHeaderId })
        .from(schema.itemReceiptInstructionItems)
        .where(inArray(schema.itemReceiptInstructionItems.orderItemId, chunk)),
    )),
  ];
  blockIfAny(instructions.map((r) => r.id), (list) => `この発注から入荷指示が作られているため削除できません(入荷指示: ${list})`);
}

/** 仕入: 支払・返品/値引/赤伝の元になっている、または仕訳を作っていれば削除できない */
export async function assertPurchaseRecognitionDeletable(env: GuardEnv, recognitionId: string): Promise<void> {
  const db = drizzle(env.DB, { schema });
  const payments = await db
    .select({ id: schema.paymentHeaderItems.paymentHeaderId })
    .from(schema.paymentHeaderItems)
    .where(eq(schema.paymentHeaderItems.purchaseRecognitionId, recognitionId));
  blockIfAny(payments.map((r) => r.id), (list) => `この仕入は支払に含まれているため削除できません(支払: ${list})。先に支払から外してください`);

  const derived = await db
    .select({ id: schema.purchaseRecognitions.id })
    .from(schema.purchaseRecognitions)
    .where(eq(schema.purchaseRecognitions.originalRecognitionId, recognitionId));
  blockIfAny(derived.map((r) => r.id), (list) => `この仕入を元にした返品・値引・赤伝があるため削除できません(仕入: ${list})`);

  const journals = await journalBatchesOf(env, "purchase_recognition", recognitionId);
  blockIfAny(journals.map((r) => r.id), () => "この仕入は仕訳を作成済みのため削除できません。訂正する場合は、赤伝(訂正)の仕入を登録してください");
}
