// BUG-164: 明細が多い伝票のうち、受注の在庫引当・引き継ぎ(見積→受注・受注→出荷・発注→入荷)・
// 受注や指示に紐づく出庫・入庫、直送完了を、別々の品目 N 件(5行と120行)で動かし、結果を確かめる。
// 単独の登録・詳細・修正・取消は inventory-many-lines.test.ts で確かめる。
import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import { stockShipmentsRouter as shipmentsBase } from "./shipments/index";
import { stockReceiptsRouter as receiptsBase } from "./receipts/index";
import { shipmentInstructionsRouter as shipmentInstructionsBase } from "./shipment-instructions/index";
import { salesOrdersRouter as salesOrdersBase } from "../sales/orders/index";
import { purchaseOrdersRouter as purchaseOrdersBase } from "../purchase/orders/index";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES, SALES_SCREEN_RESOURCES, PURCHASE_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { syncWarehousePartner } from "../../platform/partners/warehouse-partner";

const shipmentsRouter = asUserWithScreenPermissions(shipmentsBase, INVENTORY_SCREEN_RESOURCES);
const receiptsRouter = asUserWithScreenPermissions(receiptsBase, INVENTORY_SCREEN_RESOURCES);
const shipmentInstructionsRouter = asUserWithScreenPermissions(shipmentInstructionsBase, INVENTORY_SCREEN_RESOURCES);
const salesOrdersRouter = asUserWithScreenPermissions(salesOrdersBase, SALES_SCREEN_RESOURCES);
const purchaseOrdersRouter = asUserWithScreenPermissions(purchaseOrdersBase, PURCHASE_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };

type Api = { request: (input: string, init?: RequestInit, e?: unknown, ctx?: ExecutionContext) => Promise<Response> | Response };

async function call(api: Api, path: string, method: "GET" | "POST" | "PUT" | "DELETE", body?: unknown) {
  const ctx = createExecutionContext();
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  const res = await api.request(path, init, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

// 受注・発注の登録と更新は multipart(orderData の JSON 文字列)で送る
async function formCall(api: Api, path: string, method: "POST" | "PUT", key: string, payload: unknown) {
  const fd = new FormData();
  fd.set(key, JSON.stringify(payload));
  const ctx = createExecutionContext();
  const res = await api.request(path, { method, body: fd }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function insertAll<T extends Parameters<typeof db.insert>[0]>(table: T, rows: Array<Record<string, unknown>>) {
  for (let i = 0; i < rows.length; i += 50) {
    await db.batch(rows.slice(i, i + 50).map((r) => db.insert(table).values(r as never)) as never);
  }
}

const itemIds = (n: number) => Array.from({ length: n }, (_, i) => `ITM-${String(i + 1).padStart(3, "0")}`);

async function seed(n: number) {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  for (const t of [
    schema.stockTransactions, schema.stocks,
    schema.itemShipmentItems, schema.itemShipmentHeaders, schema.itemReceiptItems, schema.itemReceiptHeaders,
    schema.itemShipmentInstructionItems, schema.itemShipmentInstructions,
    schema.salesOrderItemReservations, schema.warehouseStockReservations,
    schema.salesInvoiceItems, schema.salesInvoices,
    schema.orderItems, schema.orders,
    schema.salesOrderItems, schema.salesOrders, schema.quoteItems, schema.quotes,
    schema.workflowLogs, schema.masterApprovalRequests, schema.masterApprovalContexts,
    schema.approvalFlowSteps, schema.approvalFlows, schema.userRoles, schema.roles,
    schema.partnerContacts, schema.partners, schema.locations, schema.warehouses, schema.items, schema.accounts, schema.units, schema.users,
  ]) {
    await db.delete(t);
  }
  await db.insert(schema.users).values({ id: "user-001", employeeNumber: "EMP001", email: "t@example.com", name: "テスト", isActive: true, createdAt: now, updatedAt: now });
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "商品", ...audit });
  await db.insert(schema.partners).values([
    { id: "P-1", name: "得意先1", creditLimit: 0, ...audit },
    { id: "S-1", name: "仕入先1", creditLimit: 0, ...audit },
  ]);
  await db.insert(schema.warehouses).values([
    { id: "WH-A", name: "本社倉庫", warehouseType: "INTERNAL", status: "active", ...audit },
  ]);
  await syncWarehousePartner(db, "WH-A", "user-001", now);
  await db.insert(schema.locations).values({ id: "LOC-A", warehouseId: "WH-A", name: "A-1", ...audit });
  const ids = itemIds(n);
  await insertAll(schema.items, ids.map((id) => ({ id, name: `品目${id}`, baseUnitCode: "PCS", accountCode: "ACC1", ...audit })));
  // 在庫は各品目10。受注・出庫は1行1個(欠品を試す行は別に作る)
  await insertAll(
    schema.stocks,
    ids.map((id) => ({ id: `ST-${id}`, itemId: id, warehouseId: "WH-A", locationId: "LOC-A", lotNumber: "NONE", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 10, updatedAt: now })),
  );
}

async function stockOf(itemId: string) {
  const rows = await db.select().from(schema.stocks).where(and(eq(schema.stocks.itemId, itemId), eq(schema.stocks.warehouseId, "WH-A")));
  return rows.reduce((s, r) => s + Number(r.quantity), 0);
}
async function expectStocks(ids: string[], quantity: number) {
  for (const id of ids) expect(await stockOf(id), `${id} の在庫`).toBe(quantity);
}
// 品目ごとの倉庫引当の合計
async function reservedOf(itemId: string) {
  const rows = await db.select().from(schema.warehouseStockReservations).where(eq(schema.warehouseStockReservations.itemId, itemId));
  return rows.reduce((s, r) => s + Number(r.reservedQuantity), 0);
}

const SIZES = [5, 120];

describe.each(SIZES)("受注の在庫引当・引き継ぎ・直送 明細%i行", (n) => {
  beforeEach(() => seed(n));

  const orderLines = (qty: number) => itemIds(n).map((itemId) => ({ itemId, itemName: `品目${itemId}`, inputType: "MASTER", quantity: qty, unitPrice: 100, costPrice: 50, unitCode: "PCS" }));

  // ---------- 受注の在庫引当 ----------
  describe("受注の在庫引当", () => {
    it("登録で各明細が引当され、更新で作り直され、削除で0に戻る", async () => {
      // 登録は下書き(DRAFT)。承認機能が無効の時は、更新で状態を APPROVED にすると在庫の引当が行われる
      const reg = await formCall(salesOrdersRouter, "/register", "POST", "orderData", {
        id: "SO-1", partnerId: "P-1", orderDate: "2026-12-10", items: orderLines(1),
      });
      const regBody = (await reg.json()) as { message?: string };
      expect(reg.status, regBody.message).toBe(200);
      expect(await db.select().from(schema.salesOrderItemReservations)).toHaveLength(0);

      const approve = await formCall(salesOrdersRouter, "/SO-1", "PUT", "orderData", {
        partnerId: "P-1", orderDate: "2026-12-10", status: "APPROVED", items: orderLines(1),
      });
      const approveBody = (await approve.json()) as { message?: string };
      expect(approve.status, approveBody.message).toBe(200);
      expect(await db.select().from(schema.salesOrderItemReservations)).toHaveLength(n);
      for (const id of itemIds(n)) expect(await reservedOf(id)).toBe(1);
      await expectStocks(itemIds(n), 10);

      // 更新: 数量を2にすると、引当は解放されて作り直される
      const upd = await formCall(salesOrdersRouter, "/SO-1", "PUT", "orderData", {
        partnerId: "P-1", orderDate: "2026-12-11", status: "APPROVED", items: orderLines(2),
      });
      const updBody = (await upd.json()) as { message?: string };
      expect(upd.status, updBody.message).toBe(200);
      const afterUpdate = await db.select().from(schema.salesOrderItemReservations);
      expect(afterUpdate).toHaveLength(n);
      expect(afterUpdate.reduce((s, r) => s + Number(r.reservedQuantity), 0)).toBe(n * 2);
      for (const id of itemIds(n)) expect(await reservedOf(id)).toBe(2);

      // 削除: 承認が無効の時、承認済みの受注は削除申請(request-deletion)で削除され、引当が0に戻る
      // (DELETE /:id は下書きだけを消すため、承認済みの受注には使えない)
      const del = await call(salesOrdersRouter, "/SO-1/request-deletion", "POST");
      expect(del.status).toBe(200);
      expect(await db.select().from(schema.salesOrderItemReservations)).toHaveLength(0);
      for (const id of itemIds(n)) expect(await reservedOf(id)).toBe(0);
      await expectStocks(itemIds(n), 10);
    });
  });

  // ---------- 見積→受注の引き継ぎ ----------
  describe("見積→受注の引き継ぎ", () => {
    it("見積明細から受注を作ると、見積の進捗の数量が明細ごとに正しく出る", async () => {
      await db.insert(schema.quotes).values({ id: "QT-1", partnerId: "P-1", quoteDate: now, status: "APPROVED", ...audit } as never);
      await insertAll(
        schema.quoteItems,
        itemIds(n).map((itemId, i) => ({ id: `QI-${i + 1}`, quoteId: "QT-1", itemId, itemName: `品目${itemId}`, inputType: "MASTER", quantity: 3, unitPrice: 100, amount: 300, sortOrder: i + 1, ...audit })),
      );
      const items = itemIds(n).map((itemId, i) => ({ itemId, itemName: itemId, quantity: 1, unitPrice: 100, sourceQuoteItemId: `QI-${i + 1}` }));
      const reg = await formCall(salesOrdersRouter, "/register", "POST", "orderData", { id: "SO-Q", partnerId: "P-1", orderDate: "2026-12-10", quoteId: "QT-1", items });
      const regBody = (await reg.json()) as { message?: string };
      expect(reg.status, regBody.message).toBe(200);
      const progress = await call(salesOrdersRouter, "/quote-progress/QT-1", "GET");
      expect(progress.status).toBe(200);
      const body = (await progress.json()) as Array<{ quantity: number; orderedQuantity: number; remainingQuantity: number }>;
      // 見積の明細ごとに、受注済み1・残り2(見積の数量3)になる
      expect(body).toHaveLength(n);
      expect(body.every((r) => r.quantity === 3 && r.orderedQuantity === 1 && r.remainingQuantity === 2)).toBe(true);
      const quoteItemRows = await db.select().from(schema.salesOrderItems).where(eq(schema.salesOrderItems.salesOrderId, "SO-Q"));
      expect(quoteItemRows).toHaveLength(n);
      expect(quoteItemRows.every((r) => r.sourceQuoteItemId)).toBe(true);
    });
  });

  // ---------- 受注→出荷(受注に紐づく出庫・出荷指示) ----------
  describe("受注に紐づく出庫・出荷指示", () => {
    beforeEach(async () => {
      await formCall(salesOrdersRouter, "/register", "POST", "orderData", { id: "SO-1", partnerId: "P-1", orderDate: "2026-12-10", status: "APPROVED", items: orderLines(1) });
    });

    it("受注の明細を指定して出庫すると、出荷状況が進み、引当が消費される", async () => {
      const salesItems = await db.select().from(schema.salesOrderItems).where(eq(schema.salesOrderItems.salesOrderId, "SO-1"));
      const res = await call(shipmentsRouter, "/register", "POST", {
        shippedDate: "2026-12-10",
        partnerId: "P-1",
        items: salesItems.map((si) => ({ locationId: "LOC-A", itemId: si.itemId, quantity: 1, salesOrderItemId: si.id })),
      });
      const body = (await res.json()) as { headerId?: string; message?: string };
      expect(res.status, body.message).toBe(200);
      const shipmentItems = await db.select().from(schema.itemShipmentItems).where(eq(schema.itemShipmentItems.shipmentHeaderId, body.headerId!));
      expect(shipmentItems).toHaveLength(n);
      await expectStocks(itemIds(n), 9);
      // 出荷した分の引当が消費される(残りは0)
      const left = await db.select().from(schema.salesOrderItemReservations);
      expect(left.reduce((s, r) => s + Number(r.reservedQuantity), 0)).toBe(0);
      const progress = await call(salesOrdersRouter, "/SO-1/shipment-progress", "GET");
      expect(progress.status).toBe(200);
    });

    it("出荷指示を受注から作り、その出荷指示から出庫すると、出荷指示の充足が明細ごとに進む", async () => {
      const salesItems = await db.select().from(schema.salesOrderItems).where(eq(schema.salesOrderItems.salesOrderId, "SO-1"));
      const instr = await call(shipmentInstructionsRouter, "/register", "POST", {
        partnerId: "P-1",
        warehouseId: "WH-A",
        instructedShipDate: "2026-12-10",
        items: salesItems.map((si) => ({ itemId: si.itemId, instructedQuantity: 1, salesOrderItemId: si.id })),
      });
      const instrBody = (await instr.json()) as { id?: string; headerId?: string; message?: string };
      expect(instr.status, instrBody.message).toBe(200);
      const instructionId = instrBody.id ?? instrBody.headerId!;
      const res = await call(shipmentsRouter, "/register", "POST", {
        shippedDate: "2026-12-10",
        partnerId: "P-1",
        shipmentInstructionId: instructionId,
        items: salesItems.map((si) => ({ locationId: "LOC-A", itemId: si.itemId, quantity: 1, salesOrderItemId: si.id })),
      });
      const body = (await res.json()) as { message?: string };
      expect(res.status, body.message).toBe(200);
      const detail = await call(shipmentInstructionsRouter, `/${instructionId}`, "GET");
      expect(detail.status).toBe(200);
      const detailBody = (await detail.json()) as { items: Array<{ fulfilledQuantity?: number; remainingQuantity?: number }> };
      expect(detailBody.items).toHaveLength(n);
      expect(detailBody.items.every((i) => i.fulfilledQuantity === 1 && i.remainingQuantity === 0)).toBe(true);
    });
  });

  // ---------- 発注→入荷 ----------
  describe("発注に紐づく入庫", () => {
    beforeEach(async () => {
      await db.insert(schema.orders).values({ id: "PO-1", title: "発注", partnerId: "S-1", orderDate: now, status: "APPROVED", isDirectShipment: false, totalAmount: 0, taxAmount: 0, ...audit } as never);
      await insertAll(
        schema.orderItems,
        itemIds(n).map((itemId, i) => ({ id: `POI-${i + 1}`, orderId: "PO-1", itemId, itemName: itemId, inputType: "MASTER", quantity: 2, unitPrice: 80, sortOrder: i + 1 })),
      );
    });

    it("発注の明細を指定して入庫すると、発注の入荷状況が明細ごとに進む", async () => {
      const poItems = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, "PO-1"));
      const res = await call(receiptsRouter, "/register", "POST", {
        receivedDate: "2026-12-10",
        partnerId: "S-1",
        orderId: "PO-1",
        items: poItems.map((pi) => ({ warehouseId: "WH-A", locationId: "LOC-A", itemId: pi.itemId, quantity: 1, orderItemId: pi.id })),
      });
      const body = (await res.json()) as { headerId?: string; message?: string };
      expect(res.status, body.message).toBe(200);
      const items = await db.select().from(schema.itemReceiptItems).where(eq(schema.itemReceiptItems.receiptHeaderId, body.headerId!));
      expect(items).toHaveLength(n);
      expect(items.every((i) => i.orderItemId)).toBe(true);
      await expectStocks(itemIds(n), 11);
      const progress = await call(purchaseOrdersRouter, "/PO-1/receipt-progress", "GET");
      expect(progress.status).toBe(200);
      const progressBody = JSON.stringify(await progress.json());
      expect(progressBody).toContain("POI-1");
    });
  });
});

// ---------- 直送完了(欠品・引当のある受注) ----------
describe.each(SIZES)("直送完了 欠品・引当のある受注 明細%i行", (n) => {
  beforeEach(() => seed(n));

  it("欠品のある受注の直送完了で、全行の入庫・出庫が行われ、引当と欠品(バックオーダー)が外れる", async () => {
    // 受注: 1行目だけ在庫(10)を超える12。残りは1。承認済みにして引当する(承認が無効の時の更新)
    const lines = itemIds(n).map((itemId, i) => ({ itemId, itemName: itemId, inputType: "MASTER", quantity: i === 0 ? 12 : 1, unitPrice: 100, costPrice: 50, unitCode: "PCS" }));
    await formCall(salesOrdersRouter, "/register", "POST", "orderData", { id: "SO-1", partnerId: "P-1", orderDate: "2026-12-10", items: lines });
    const approve = await formCall(salesOrdersRouter, "/SO-1", "PUT", "orderData", { partnerId: "P-1", orderDate: "2026-12-10", status: "APPROVED", items: lines });
    const approveBody = (await approve.json()) as { message?: string };
    expect(approve.status, approveBody.message).toBe(200);
    // 引当の確認: 1行目は在庫10まで、残り2は欠品
    const salesItems = await db.select().from(schema.salesOrderItems).where(eq(schema.salesOrderItems.salesOrderId, "SO-1"));
    expect(salesItems).toHaveLength(n);
    const first = salesItems.find((r) => r.itemId === "ITM-001")!;
    expect(Number(first.backorderedQuantity)).toBe(2);
    expect(await reservedOf("ITM-001")).toBe(10);
    for (const id of itemIds(n).slice(1)) expect(await reservedOf(id)).toBe(1);

    // 直送の発注: 受注の明細ごとに発注(数量は受注と同じ)
    await db.insert(schema.orders).values({ id: "PO-1", title: "直送の発注", partnerId: "S-1", orderDate: now, status: "APPROVED", isDirectShipment: true, directSalesOrderId: "SO-1", totalAmount: 0, taxAmount: 0, ...audit } as never);
    await insertAll(
      schema.orderItems,
      salesItems.map((si, i) => ({ id: `POI-${i + 1}`, orderId: "PO-1", itemId: si.itemId, itemName: si.itemId, inputType: "MASTER", quantity: Number(si.quantity), unitPrice: 80, sortOrder: i + 1, salesOrderItemId: si.id })),
    );
    const poItems = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, "PO-1"));
    const completion = await call(purchaseOrdersRouter, "/PO-1/direct-shipment-completion", "POST", {
      completedDate: "2026-12-12",
      items: poItems.map((pi) => ({ orderItemId: pi.id, quantity: Number(pi.quantity) })),
    });
    const completionBody = (await completion.json()) as { message?: string };
    expect(completion.status, completionBody.message).toBe(200);

    // 直送: 入庫と出庫がそれぞれ全行で作られ、受注の出荷状況が出荷済みになる
    const receipts = await db.select().from(schema.itemReceiptHeaders).where(eq(schema.itemReceiptHeaders.orderId, "PO-1"));
    expect(receipts).toHaveLength(1);
    expect(await db.select().from(schema.itemReceiptItems).where(eq(schema.itemReceiptItems.receiptHeaderId, receipts[0].id))).toHaveLength(n);
    const shipments = await db.select().from(schema.itemShipmentHeaders).where(eq(schema.itemShipmentHeaders.salesOrderId, "SO-1"));
    expect(shipments).toHaveLength(1);
    expect(await db.select().from(schema.itemShipmentItems).where(eq(schema.itemShipmentItems.shipmentHeaderId, shipments[0].id))).toHaveLength(n);
    // 入庫と出庫は同数のため、在庫は元の10のまま
    await expectStocks(itemIds(n), 10);

    // 引当は外れ、欠品(バックオーダー)も残らない
    expect(await db.select().from(schema.salesOrderItemReservations)).toHaveLength(0);
    for (const id of itemIds(n)) expect(await reservedOf(id)).toBe(0);
    const afterItems = await db.select().from(schema.salesOrderItems).where(eq(schema.salesOrderItems.salesOrderId, "SO-1"));
    expect(afterItems.every((r) => Number(r.backorderedQuantity) === 0)).toBe(true);
    const [so] = await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, "SO-1"));
    expect(so.shipmentStatus).toBe("SHIPPED");
  });
});
