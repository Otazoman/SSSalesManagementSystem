// BUG-164: 明細が100行を超える在庫系の伝票(D1 の1クエリの変数の上限100)の確認。
// 別々の品目を N 件(5行と120行)使い、出庫・入庫・倉庫間移動・出荷指示・入荷指示の登録・詳細・更新(修正して再申請)・取消と、
// 在庫数・明細数・伝票の状態が正しいことを、操作ごとに分けて確かめる。
// 受注・発注の引当や進捗は inventory-many-lines-reservation.test.ts で確かめる。
import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import { stockShipmentsRouter as shipmentsBase } from "./shipments/index";
import { stockReceiptsRouter as receiptsBase } from "./receipts/index";
import { stockTransfersRouter as transfersBase } from "./transfers/index";
import { shipmentInstructionsRouter as shipmentInstructionsBase } from "./shipment-instructions/index";
import { receiptInstructionsRouter as receiptInstructionsBase } from "./receipt-instructions/index";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { syncWarehousePartner } from "../../platform/partners/warehouse-partner";

const shipmentsRouter = asUserWithScreenPermissions(shipmentsBase, INVENTORY_SCREEN_RESOURCES);
const receiptsRouter = asUserWithScreenPermissions(receiptsBase, INVENTORY_SCREEN_RESOURCES);
const transfersRouter = asUserWithScreenPermissions(transfersBase, INVENTORY_SCREEN_RESOURCES);
const shipmentInstructionsRouter = asUserWithScreenPermissions(shipmentInstructionsBase, INVENTORY_SCREEN_RESOURCES);
const receiptInstructionsRouter = asUserWithScreenPermissions(receiptInstructionsBase, INVENTORY_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };

type Api = { request: (input: string, init?: RequestInit, e?: unknown, ctx?: ExecutionContext) => Promise<Response> | Response };

async function call(api: Api, path: string, method: "GET" | "POST" | "PUT", body?: unknown) {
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

// 行数に関係なく、1回の文の変数を100個以下に保つため、1行ずつの insert を batch にまとめる
async function insertAll<T extends Parameters<typeof db.insert>[0]>(table: T, rows: Array<Record<string, unknown>>) {
  for (let i = 0; i < rows.length; i += 50) {
    await db.batch(rows.slice(i, i + 50).map((r) => db.insert(table).values(r as never)) as never);
  }
}

// 別々の品目 ITM-001..ITM-n(各品目は WH-A の LOC-A に在庫10)
const itemIds = (n: number) => Array.from({ length: n }, (_, i) => `ITM-${String(i + 1).padStart(3, "0")}`);

async function seed(n: number) {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  for (const t of [
    schema.stockTransactions, schema.stocks,
    schema.itemShipmentItems, schema.itemShipmentHeaders, schema.itemReceiptItems, schema.itemReceiptHeaders,
    schema.stockTransferItems, schema.stockTransfers,
    schema.itemShipmentInstructionItems, schema.itemShipmentInstructions,
    schema.itemReceiptInstructionItems, schema.itemReceiptInstructions,
    schema.salesOrderItemReservations, schema.warehouseStockReservations,
    schema.orderItems, schema.orders, schema.salesOrderItems, schema.salesOrders,
    schema.workflowLogs, schema.masterApprovalRequests, schema.masterApprovalContexts,
    schema.approvalFlowSteps, schema.approvalFlows, schema.userRoles, schema.roles,
    schema.partnerContacts, schema.partners, schema.locations, schema.warehouses, schema.items, schema.accounts, schema.units, schema.users,
  ]) {
    await db.delete(t);
  }
  await db.insert(schema.users).values({ id: "user-001", employeeNumber: "EMP001", email: "t@example.com", name: "テスト", isActive: true, createdAt: now, updatedAt: now });
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "商品", ...audit });
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", creditLimit: 0, ...audit });
  await db.insert(schema.warehouses).values([
    { id: "WH-A", name: "本社倉庫", warehouseType: "INTERNAL", status: "active", ...audit },
    { id: "WH-B", name: "第二倉庫", warehouseType: "INTERNAL", status: "active", ...audit },
  ]);
  for (const id of ["WH-A", "WH-B"]) await syncWarehousePartner(db, id, "user-001", now);
  await db.insert(schema.locations).values([
    { id: "LOC-A", warehouseId: "WH-A", name: "A-1", ...audit },
    { id: "LOC-B", warehouseId: "WH-B", name: "B-1", ...audit },
  ]);
  const ids = itemIds(n);
  await insertAll(schema.items, ids.map((id) => ({ id, name: `品目${id}`, baseUnitCode: "PCS", accountCode: "ACC1", ...audit })));
  await insertAll(
    schema.stocks,
    ids.map((id) => ({ id: `ST-${id}`, itemId: id, warehouseId: "WH-A", locationId: "LOC-A", lotNumber: "NONE", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 10, updatedAt: now })),
  );
}

// 品目ごとの在庫数(WH-A/LOC-A と WH-B の合計)
async function stockOf(itemId: string, warehouseId: string) {
  const rows = await db
    .select()
    .from(schema.stocks)
    .where(and(eq(schema.stocks.itemId, itemId), eq(schema.stocks.warehouseId, warehouseId)));
  return rows.reduce((sum, r) => sum + Number(r.quantity), 0);
}
async function expectStocks(ids: string[], warehouseId: string, quantity: number) {
  const rows = await db.select().from(schema.stocks).where(eq(schema.stocks.warehouseId, warehouseId));
  for (const id of ids) {
    const row = rows.find((r) => r.itemId === id);
    expect(Number(row?.quantity ?? 0), `${warehouseId} の ${id} の在庫`).toBe(quantity);
  }
}

// 伝票が1件でも分割されずに入っていることを確かめる(明細数・全行)
async function expectNoDuplicatedHeaders(table: "itemShipmentHeaders" | "itemReceiptHeaders" | "stockTransfers") {
  const rows = await db.select().from(schema[table]);
  expect(rows).toHaveLength(1);
}

const SIZES = [5, 120];

describe.each(SIZES)("在庫系の伝票 明細%i行", (n) => {
  beforeEach(() => seed(n));

  // ---------- 出庫 ----------
  describe("出庫", () => {
    const lines = (qty = 1) => itemIds(n).map((itemId) => ({ locationId: "LOC-A", itemId, quantity: qty }));

    it("登録(単独): 全明細が出庫され、各品目の在庫が減る", async () => {
      const res = await call(shipmentsRouter, "/register", "POST", { shippedDate: "2026-12-10", items: lines(1), partnerId: "P-1" });
      const body = (await res.json()) as { headerId?: string; message?: string };
      expect(res.status, body.message).toBe(200);
      const [header] = await db.select().from(schema.itemShipmentHeaders).where(eq(schema.itemShipmentHeaders.id, body.headerId!));
      expect(header.status).toBe("APPROVED");
      const items = await db.select().from(schema.itemShipmentItems).where(eq(schema.itemShipmentItems.shipmentHeaderId, body.headerId!));
      expect(items).toHaveLength(n);
      await expectStocks(itemIds(n), "WH-A", 9);
    });

    it("詳細: 登録した明細が全件返る", async () => {
      const { headerId: id } = (await (await call(shipmentsRouter, "/register", "POST", { shippedDate: "2026-12-10", items: lines(1), partnerId: "P-1" })).json()) as { headerId: string };
      const res = await call(shipmentsRouter, `/${id}`, "GET");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { header: { id: string }; items: Array<{ itemId: string }> };
      expect(body.items).toHaveLength(n);
      expect(new Set(body.items.map((i) => i.itemId))).toEqual(new Set(itemIds(n)));
    });

    it("修正して再申請: 差戻し状態の出庫を、同じ番号のまま数量を変えて書き換え、在庫を差し替える", async () => {
      const { headerId: id } = (await (await call(shipmentsRouter, "/register", "POST", { shippedDate: "2026-12-10", items: lines(1), partnerId: "P-1" })).json()) as { headerId: string };
      // 差戻しは承認の画面を通すため、ここでは差戻し状態の伝票を直接作る。差戻しの状態では在庫は未反映のため、登録前の在庫(10)に戻す
      await db.update(schema.itemShipmentHeaders).set({ status: "REMANDED" }).where(eq(schema.itemShipmentHeaders.id, id));
      await db.update(schema.stocks).set({ quantity: 10 }).where(eq(schema.stocks.warehouseId, "WH-A"));
      const res = await call(shipmentsRouter, `/${id}`, "PUT", { shippedDate: "2026-12-11", items: lines(2), partnerId: "P-1" });
      const body = (await res.json()) as { message?: string };
      expect(res.status, body.message).toBe(200);
      const items = await db.select().from(schema.itemShipmentItems).where(eq(schema.itemShipmentItems.shipmentHeaderId, id));
      expect(items).toHaveLength(n);
      await expectStocks(itemIds(n), "WH-A", 8);
      await expectNoDuplicatedHeaders("itemShipmentHeaders");
    });
  });

  // ---------- 入庫 ----------
  describe("入庫", () => {
    const lines = (qty = 1) => itemIds(n).map((itemId) => ({ warehouseId: "WH-A", locationId: "LOC-A", itemId, quantity: qty }));

    it("登録(単独): 全明細が入庫され、各品目の在庫が増える", async () => {
      const res = await call(receiptsRouter, "/register", "POST", { receivedDate: "2026-12-10", items: lines(1), partnerId: "P-1" });
      const body = (await res.json()) as { headerId?: string; message?: string };
      expect(res.status, body.message).toBe(200);
      const items = await db.select().from(schema.itemReceiptItems).where(eq(schema.itemReceiptItems.receiptHeaderId, body.headerId!));
      expect(items).toHaveLength(n);
      await expectStocks(itemIds(n), "WH-A", 11);
    });

    it("入荷指示から: 入荷指示の明細と紐づけて入庫し、在庫が増える", async () => {
      const instr = await call(receiptInstructionsRouter, "/register", "POST", {
        partnerId: "P-1",
        warehouseId: "WH-A",
        instructedReceiveDate: "2026-12-10",
        items: itemIds(n).map((itemId) => ({ itemId, instructedQuantity: 1 })),
      });
      const instrBody = (await instr.json()) as { id?: string; headerId?: string; message?: string };
      expect(instr.status, instrBody.message).toBe(200);
      const instructionId = instrBody.id ?? instrBody.headerId!;
      const res = await call(receiptsRouter, "/register", "POST", {
        receivedDate: "2026-12-10",
        partnerId: "P-1",
        receiptInstructionId: instructionId,
        items: lines(1),
      });
      const body = (await res.json()) as { headerId?: string; message?: string };
      expect(res.status, body.message).toBe(200);
      const [header] = await db.select().from(schema.itemReceiptHeaders).where(eq(schema.itemReceiptHeaders.id, body.headerId!));
      expect(header.receiptInstructionId).toBe(instructionId);
      await expectStocks(itemIds(n), "WH-A", 11);
    });

    it("修正して再申請: 差戻し状態の入庫を、同じ番号のまま数量を変えて書き換え、在庫を差し替える", async () => {
      const res = await call(receiptsRouter, "/register", "POST", { receivedDate: "2026-12-10", items: lines(1), partnerId: "P-1" });
      const { headerId } = (await res.json()) as { headerId: string };
      // 差戻しの状態では在庫は未反映のため、登録前の在庫(10)に戻してから再申請する
      await db.update(schema.itemReceiptHeaders).set({ status: "REMANDED" }).where(eq(schema.itemReceiptHeaders.id, headerId));
      await db.update(schema.stocks).set({ quantity: 10 }).where(eq(schema.stocks.warehouseId, "WH-A"));
      const put = await call(receiptsRouter, `/${headerId}`, "PUT", { receivedDate: "2026-12-11", items: lines(3), partnerId: "P-1" });
      const body = (await put.json()) as { message?: string };
      expect(put.status, body.message).toBe(200);
      const items = await db.select().from(schema.itemReceiptItems).where(eq(schema.itemReceiptItems.receiptHeaderId, headerId));
      expect(items).toHaveLength(n);
      // 差戻しの時点で在庫は10のため、3を入れると13
      await expectStocks(itemIds(n), "WH-A", 13);
      await expectNoDuplicatedHeaders("itemReceiptHeaders");
    });
  });

  // ---------- 倉庫間移動 ----------
  describe("倉庫間移動", () => {
    const lines = (qty = 1) => itemIds(n).map((itemId) => ({ locationId: "LOC-A", itemId, quantity: qty }));

    it("登録: 移動元の在庫が減り、移動は輸送中になる", async () => {
      const res = await call(transfersRouter, "/register", "POST", {
        sourceWarehouseId: "WH-A",
        destinationWarehouseId: "WH-B",
        shippedDate: "2026-12-10",
        items: lines(1),
      });
      const body = (await res.json()) as { id?: string; status?: string; message?: string };
      expect(res.status, body.message).toBe(200);
      expect(body.status).toBe("IN_TRANSIT");
      const items = await db.select().from(schema.stockTransferItems).where(eq(schema.stockTransferItems.transferId, body.id!));
      expect(items).toHaveLength(n);
      await expectStocks(itemIds(n), "WH-A", 9);
    });

    it("詳細と入庫(受領): 移動の全明細を移動先で入庫すると、移動は入庫済みになり移動先の在庫が増える", async () => {
      const reg = await call(transfersRouter, "/register", "POST", {
        sourceWarehouseId: "WH-A",
        destinationWarehouseId: "WH-B",
        shippedDate: "2026-12-10",
        items: lines(1),
      });
      const { id } = (await reg.json()) as { id: string };
      const detail = await call(transfersRouter, `/${id}`, "GET");
      expect(detail.status).toBe(200);
      const detailBody = (await detail.json()) as { items: Array<{ id: string }> };
      expect(detailBody.items).toHaveLength(n);

      const recv = await call(transfersRouter, `/${id}/receive`, "POST", {
        receivedDate: "2026-12-11",
        items: detailBody.items.map((i) => ({ transferItemId: i.id, locationId: "LOC-B", quantity: 1 })),
      });
      const recvBody = (await recv.json()) as { message?: string };
      expect(recv.status, recvBody.message).toBe(200);
      const [transfer] = await db.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.id, id));
      expect(transfer.status).toBe("RECEIVED");
      await expectStocks(itemIds(n), "WH-B", 1);
    });

    it("差異で完了: 一部だけ入庫して差異で閉じると、差異数量が明細ごとに残る", async () => {
      const reg = await call(transfersRouter, "/register", "POST", {
        sourceWarehouseId: "WH-A",
        destinationWarehouseId: "WH-B",
        shippedDate: "2026-12-10",
        items: lines(2),
      });
      const { id } = (await reg.json()) as { id: string };
      const items = await db.select().from(schema.stockTransferItems).where(eq(schema.stockTransferItems.transferId, id));
      const recv = await call(transfersRouter, `/${id}/receive`, "POST", {
        receivedDate: "2026-12-11",
        items: items.map((i) => ({ transferItemId: i.id, locationId: "LOC-B", quantity: 1 })),
      });
      expect(recv.status).toBe(200);
      const close = await call(transfersRouter, `/${id}/close`, "POST", { reason: "輸送中の破損" });
      expect(close.status).toBe(200);
      const [transfer] = await db.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.id, id));
      expect(transfer.status).toBe("CLOSED_WITH_DIFFERENCE");
      const after = await db.select().from(schema.stockTransferItems).where(eq(schema.stockTransferItems.transferId, id));
      expect(after.every((i) => i.differenceQuantity === 1)).toBe(true);
      await expectStocks(itemIds(n), "WH-B", 1);
    });
  });

  // ---------- 出荷指示 ----------
  describe("出荷指示", () => {
    const lines = (qty: number) => itemIds(n).map((itemId) => ({ itemId, instructedQuantity: qty }));

    it("登録(単独)・詳細: 全明細が登録され、詳細で全件返る", async () => {
      const res = await call(shipmentInstructionsRouter, "/register", "POST", {
        partnerId: "P-1",
        warehouseId: "WH-A",
        instructedShipDate: "2026-12-10",
        items: lines(1),
      });
      const body = (await res.json()) as { id?: string; headerId?: string; message?: string };
      expect(res.status, body.message).toBe(200);
      const id = body.id ?? body.headerId!;
      const detail = await call(shipmentInstructionsRouter, `/${id}`, "GET");
      expect(detail.status).toBe(200);
      const detailBody = (await detail.json()) as { items: unknown[] };
      expect(detailBody.items).toHaveLength(n);
    });

    it("修正して再申請: 差戻し状態の出荷指示を、全明細を入れ替えて数量を変え、明細数が変わらない", async () => {
      const res = await call(shipmentInstructionsRouter, "/register", "POST", { partnerId: "P-1", warehouseId: "WH-A", instructedShipDate: "2026-12-10", items: lines(1) });
      const body = (await res.json()) as { id?: string; headerId?: string };
      const id = body.id ?? body.headerId!;
      await db.update(schema.itemShipmentInstructions).set({ status: "REMANDED" }).where(eq(schema.itemShipmentInstructions.id, id));
      const put = await call(shipmentInstructionsRouter, `/${id}`, "PUT", { partnerId: "P-1", warehouseId: "WH-A", instructedShipDate: "2026-12-12", items: lines(2) });
      const putBody = (await put.json()) as { message?: string };
      expect(put.status, putBody.message).toBe(200);
      const items = await db.select().from(schema.itemShipmentInstructionItems).where(eq(schema.itemShipmentInstructionItems.instructionHeaderId, id));
      expect(items).toHaveLength(n);
      expect(items.every((i) => Number(i.instructedQuantity) === 2)).toBe(true);
    });

    it("取消: 明細を残したまま伝票が取消状態になる", async () => {
      const res = await call(shipmentInstructionsRouter, "/register", "POST", { partnerId: "P-1", warehouseId: "WH-A", instructedShipDate: "2026-12-10", items: lines(1) });
      const body = (await res.json()) as { id?: string; headerId?: string };
      const id = body.id ?? body.headerId!;
      const cancel = await call(shipmentInstructionsRouter, `/${id}/cancel`, "POST");
      expect(cancel.status).toBe(200);
      const [header] = await db.select().from(schema.itemShipmentInstructions).where(eq(schema.itemShipmentInstructions.id, id));
      expect(header.status).toBe("CANCELED");
    });
  });

  // ---------- 入荷指示 ----------
  describe("入荷指示", () => {
    const lines = (qty: number) => itemIds(n).map((itemId) => ({ itemId, instructedQuantity: qty }));

    it("登録(単独)・詳細: 全明細が登録され、詳細で全件返る", async () => {
      const res = await call(receiptInstructionsRouter, "/register", "POST", {
        partnerId: "P-1",
        warehouseId: "WH-A",
        instructedReceiveDate: "2026-12-10",
        items: lines(1),
      });
      const body = (await res.json()) as { id?: string; headerId?: string; message?: string };
      expect(res.status, body.message).toBe(200);
      const id = body.id ?? body.headerId!;
      const detail = await call(receiptInstructionsRouter, `/${id}`, "GET");
      expect(detail.status).toBe(200);
      const detailBody = (await detail.json()) as { items: unknown[] };
      expect(detailBody.items).toHaveLength(n);
    });

    it("修正して再申請: 差戻し状態の入荷指示を、全明細を入れ替えて数量を変え、明細数が変わらない", async () => {
      const res = await call(receiptInstructionsRouter, "/register", "POST", { partnerId: "P-1", warehouseId: "WH-A", instructedReceiveDate: "2026-12-10", items: lines(1) });
      const body = (await res.json()) as { id?: string; headerId?: string };
      const id = body.id ?? body.headerId!;
      await db.update(schema.itemReceiptInstructions).set({ status: "REMANDED" }).where(eq(schema.itemReceiptInstructions.id, id));
      const put = await call(receiptInstructionsRouter, `/${id}`, "PUT", { partnerId: "P-1", warehouseId: "WH-A", instructedReceiveDate: "2026-12-12", items: lines(2) });
      const putBody = (await put.json()) as { message?: string };
      expect(put.status, putBody.message).toBe(200);
      const items = await db.select().from(schema.itemReceiptInstructionItems).where(eq(schema.itemReceiptInstructionItems.instructionHeaderId, id));
      expect(items).toHaveLength(n);
      expect(items.every((i) => Number(i.instructedQuantity) === 2)).toBe(true);
    });

    it("取消: 明細を残したまま伝票が取消状態になる", async () => {
      const res = await call(receiptInstructionsRouter, "/register", "POST", { partnerId: "P-1", warehouseId: "WH-A", instructedReceiveDate: "2026-12-10", items: lines(1) });
      const body = (await res.json()) as { id?: string; headerId?: string };
      const id = body.id ?? body.headerId!;
      const cancel = await call(receiptInstructionsRouter, `/${id}/cancel`, "POST");
      expect(cancel.status).toBe(200);
      const [header] = await db.select().from(schema.itemReceiptInstructions).where(eq(schema.itemReceiptInstructions.id, id));
      expect(header.status).toBe("CANCELED");
    });
  });
});

// ---------- CSV一括登録(1ファイル=1伝票。明細は CSV の行数だけ入る) ----------
describe.each(SIZES)("在庫系のCSV一括登録 明細%i行", (n) => {
  beforeEach(() => seed(n));

  it("出庫のCSV: 行数分の明細が1件の出庫になり、在庫が減る", async () => {
    const csv = ["shippedDate,locationId,itemId,quantity", ...itemIds(n).map((id) => `2026-12-10,LOC-A,${id},1`)].join("\n") + "\n";
    const res = await call(shipmentsRouter, "/bulk-register", "POST", { csvData: csv });
    const body = (await res.json()) as { message?: string };
    expect(res.status, body.message).toBe(200);
    const headers = await db.select().from(schema.itemShipmentHeaders);
    expect(headers).toHaveLength(1);
    const items = await db.select().from(schema.itemShipmentItems).where(eq(schema.itemShipmentItems.shipmentHeaderId, headers[0].id));
    expect(items).toHaveLength(n);
    await expectStocks(itemIds(n), "WH-A", 9);
  });

  it("入庫のCSV: 行数分の明細が1件の入庫になり、在庫が増える", async () => {
    const csv = ["receivedDate,itemId,warehouseId,locationId,quantity", ...itemIds(n).map((id) => `2026-12-10,${id},WH-A,LOC-A,2`)].join("\n") + "\n";
    const res = await call(receiptsRouter, "/bulk-register", "POST", { csvData: csv });
    const body = (await res.json()) as { message?: string };
    expect(res.status, body.message).toBe(200);
    const headers = await db.select().from(schema.itemReceiptHeaders);
    expect(headers).toHaveLength(1);
    const items = await db.select().from(schema.itemReceiptItems).where(eq(schema.itemReceiptItems.receiptHeaderId, headers[0].id));
    expect(items).toHaveLength(n);
    await expectStocks(itemIds(n), "WH-A", 12);
  });
});
