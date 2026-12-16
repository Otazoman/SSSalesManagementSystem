import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema";
import { shipmentInstructionsRouter as shipmentInstructionsRouterBase } from "./inventory/shipment-instructions/index";
import { receiptInstructionsRouter as receiptInstructionsRouterBase } from "./inventory/receipt-instructions/index";
import { salesOrdersRouter as salesOrdersRouterBase } from "./sales/orders/index";
import { PaymentService } from "./purchase/payment/payment.service";
import { PaymentRepository } from "./purchase/payment/payment.repository";
import { createTestRequestScope } from "../platform/http/request-scope.test-helper";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES, SALES_SCREEN_RESOURCES } from "../../test/support/screen-permission";
import { queryCountingEnv } from "../../test/support/query-counter";

/**
 * BUG-166: 明細の件数が増えても、D1 を使う回数が増えないことを確かめる。
 * 明細ごとに DB を読んでいた処理を、伝票の全明細の分まとめて読む形に直したため(支払の検収記録の明細、
 * 出荷指示・入荷指示の品目と勘定科目、受注の在庫不足の事前チェック)。
 * 件数 5 と 120 で、D1 を使う回数(test/support/query-counter.ts で数える)が同じことを確かめる。
 * 同時に、保存された件数と応答が成功であることも確かめる。
 */

const db = drizzle(env.DB, { schema });
const now = new Date("2026-12-01T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };
const SMALL = 5;
const LARGE = 120;
// 品目・取引先などの IN 句は fetchInChunks で80件ずつに分けるため、120件では80件を超えた分の問い合わせが1回増える。
// それ以外は件数によらず同じ。80件(分割の境目)では同じ回数になることを確かめ済み
const MAX_EXTRA_FOR_CHUNK = 1;

// D1 の1クエリあたりのバインド変数の上限(100個)を超えないように、少しずつ挿入する
function chunks<T>(rows: T[], size = 5): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

async function clearDb() {
  await db.delete(schema.paymentDisbursements);
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.itemShipmentInstructionItems);
  await db.delete(schema.itemShipmentInstructions);
  await db.delete(schema.itemReceiptInstructionItems);
  await db.delete(schema.itemReceiptInstructions);
  await db.delete(schema.itemReceiptItems);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.salesOrderItemReservations);
  await db.delete(schema.warehouseStockReservations);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.stocks);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.taxCategories);
  await db.delete(schema.partners);
  await db.delete(schema.users);
}

async function seedBase() {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", ...audit });
  await db.insert(schema.warehouses).values([
    { id: "WH1", name: "本社倉庫", ...audit },
    { id: "WH2", name: "外部倉庫", warehouseType: "EXTERNAL", ...audit },
  ]);
  await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "棚A", ...audit });
  await db.insert(schema.partners).values([
    { id: "PARTNER1", name: "テスト取引先", ...audit },
    { id: "partner-1", name: "取引先partner-1", creditLimit: 0, ...audit },
    { id: "P-1", name: "取引先P-1", ...audit },
  ]);
  await db.insert(schema.taxCategories).values({ code: "TAX_10", name: "10%標準税率", taxType: "STANDARD", taxRate: 0.1 });
}

async function seedItems(n: number) {
  const rows = Array.from({ length: n }, (_, i) => ({
    id: `ITEM-${i}`,
    name: `品目${i}`,
    baseUnitCode: "PCS",
    accountCode: "ACC1",
    ...audit,
  }));
  for (const part of chunks(rows)) await db.insert(schema.items).values(part);
}

// 出荷指示・入荷指示の登録(POST /register)。品目の数だけ明細を送る
function instructionBody(n: number, dateKey: "instructedShipDate" | "instructedReceiveDate") {
  return {
    partnerId: "PARTNER1",
    warehouseId: "WH2",
    [dateKey]: "2026-08-25",
    items: Array.from({ length: n }, (_, i) => ({ itemId: `ITEM-${i}`, instructedQuantity: 10 })),
  };
}

async function postJson(
  router: { request: (input: string, init: RequestInit, e: unknown, ctx: ExecutionContext) => Response | Promise<Response> },
  path: string,
  body: unknown,
  e: unknown,
) {
  const ctx = createExecutionContext();
  const res = await router.request(
    path,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    e,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

const shipmentRouter = asUserWithScreenPermissions(shipmentInstructionsRouterBase, INVENTORY_SCREEN_RESOURCES);
const receiptRouter = asUserWithScreenPermissions(receiptInstructionsRouterBase, INVENTORY_SCREEN_RESOURCES);
const salesRouter = asUserWithScreenPermissions(salesOrdersRouterBase, SALES_SCREEN_RESOURCES);

beforeEach(async () => {
  await clearDb();
});

describe("BUG-166: 出荷指示の登録", () => {
  async function run(n: number) {
    await clearDb();
    await seedBase();
    await seedItems(n);
    const counter = queryCountingEnv();
    const res = await postJson(shipmentRouter, "/register", instructionBody(n, "instructedShipDate"), counter.env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; headerId: string };
    expect(body.success).toBe(true);
    const lines = await db
      .select()
      .from(schema.itemShipmentInstructionItems)
      .where(eq(schema.itemShipmentInstructionItems.instructionHeaderId, body.headerId));
    expect(lines).toHaveLength(n);
    return counter.count;
  }

  it("明細の件数(5件と120件)で D1 を使う回数が同じ", async () => {
    const small = await run(SMALL);
    const large = await run(LARGE);
    expect(large - small).toBeLessThanOrEqual(MAX_EXTRA_FOR_CHUNK);
  }, 120000);
});

describe("BUG-166: 入荷指示の登録", () => {
  async function run(n: number) {
    await clearDb();
    await seedBase();
    await seedItems(n);
    const counter = queryCountingEnv();
    const res = await postJson(receiptRouter, "/register", instructionBody(n, "instructedReceiveDate"), counter.env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; headerId: string };
    expect(body.success).toBe(true);
    const lines = await db
      .select()
      .from(schema.itemReceiptInstructionItems)
      .where(eq(schema.itemReceiptInstructionItems.instructionHeaderId, body.headerId));
    expect(lines).toHaveLength(n);
    return counter.count;
  }

  it("明細の件数(5件と120件)で D1 を使う回数が同じ", async () => {
    const small = await run(SMALL);
    const large = await run(LARGE);
    expect(large - small).toBeLessThanOrEqual(MAX_EXTRA_FOR_CHUNK);
  }, 120000);
});

describe("BUG-166: 受注の登録(下書き・倉庫在庫のある品目。在庫不足の事前チェックを通る)", () => {
  async function run(n: number) {
    await clearDb();
    await seedBase();
    await seedItems(n);
    // 在庫は1個だけ。受注は各2個なので、在庫不足の事前チェック(previewStockShortage)が警告を出す
    const stocks = Array.from({ length: n }, (_, i) => ({
      id: `STOCK-${i}`,
      itemId: `ITEM-${i}`,
      warehouseId: "WH1",
      locationId: "LOC1",
      lotNumber: "NONE",
      accountCode: "ACC1",
      qualityStatus: "NORMAL",
      quantity: 1,
      updatedAt: now,
    }));
    for (const part of chunks(stocks)) await db.insert(schema.stocks).values(part);

    const payload = {
      orderDate: "2026-01-01",
      partnerId: "partner-1",
      title: `BUG-166 ${n}件`,
      status: "DRAFT",
      items: Array.from({ length: n }, (_, i) => ({
        itemId: `ITEM-${i}`,
        itemName: `品目${i}`,
        inputType: "MASTER",
        quantity: 2,
        unitPrice: 1000,
        unitCode: "PCS",
        taxCategoryCode: "TAX_10",
      })),
    };
    const formData = new FormData();
    formData.append("orderData", JSON.stringify(payload));
    const counter = queryCountingEnv();
    const ctx = createExecutionContext();
    const res = await salesRouter.request("/register", { method: "POST", body: formData }, counter.env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; id: string; message?: string };
    expect(body.success).toBe(true);
    const order = await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, body.id));
    expect(order[0].status).toBe("DRAFT");
    const lines = await db.select().from(schema.salesOrderItems).where(eq(schema.salesOrderItems.salesOrderId, body.id));
    expect(lines).toHaveLength(n);
    return counter.count;
  }

  it("明細の件数(5件と120件)で D1 を使う回数が同じ", async () => {
    const small = await run(SMALL);
    const large = await run(LARGE);
    expect(large - small).toBeLessThanOrEqual(MAX_EXTRA_FOR_CHUNK);
  }, 120000);
});

describe("BUG-166: 支払の作成(検収記録をまとめて選択)", () => {
  async function run(n: number) {
    await clearDb();
    await seedBase();
    await seedItems(1);
    // 受注(発注)・発注明細・承認済みの検収記録・検収記録の明細を、検収記録ごとに用意する(単価1000×数量10、税10%)
    const orders = Array.from({ length: n }, (_, i) => ({
      id: `REC-${i}-ORDER`,
      partnerId: "P-1",
      orderDate: now,
      status: "APPROVED",
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    }));
    for (const part of chunks(orders)) await db.insert(schema.orders).values(part);
    const orderItems = Array.from({ length: n }, (_, i) => ({
      id: `REC-${i}-ORDER-ITEM`,
      orderId: `REC-${i}-ORDER`,
      itemId: "ITEM-0",
      quantity: 10,
      unitPrice: 1000,
      unitCode: "PCS",
      taxCategoryCode: "TAX_10",
      sortOrder: 0,
    }));
    for (const part of chunks(orderItems)) await db.insert(schema.orderItems).values(part);
    const headers = Array.from({ length: n }, (_, i) => ({
      id: `REC-${i}`,
      partnerId: "P-1",
      orderId: `REC-${i}-ORDER`,
      receivedDate: now,
      status: "APPROVED",
      createdBy: "EMP001",
      createdAt: now,
    }));
    for (const part of chunks(headers)) await db.insert(schema.itemReceiptHeaders).values(part);
    const receiptItems = Array.from({ length: n }, (_, i) => ({
      id: `REC-${i}-ITEM`,
      receiptHeaderId: `REC-${i}`,
      orderItemId: `REC-${i}-ORDER-ITEM`,
      itemId: "ITEM-0",
      warehouseId: "WH1",
      locationId: "LOC1",
      receivedQuantity: 10,
      accountCode: "ACC1",
    }));
    for (const part of chunks(receiptItems)) await db.insert(schema.itemReceiptItems).values(part);

    const counter = queryCountingEnv();
    const service = new PaymentService(new PaymentRepository(counter.env.DB), createTestRequestScope(counter.env));
    const result = await service.createPayment({
      partnerId: "P-1",
      // 都度支払は1件だけのため、複数の検収記録は締め支払(PERIODIC)で選ぶ
      mode: "PERIODIC",
      paymentDate: now.toISOString(),
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      title: null,
      memo: null,
      purchaseRecognitionIds: [],
      itemReceipts: Array.from({ length: n }, (_, i) => ({ id: `REC-${i}` })),
    });
    expect(result.success).toBe(true);
    const header = await db.select().from(schema.paymentHeaders).where(eq(schema.paymentHeaders.id, result.id));
    expect(header[0].totalAmount).toBe(n * 11000);
    expect(header[0].taxAmount).toBe(n * 1000);
    const lines = await db
      .select()
      .from(schema.paymentHeaderItems)
      .where(eq(schema.paymentHeaderItems.paymentHeaderId, result.id));
    expect(lines).toHaveLength(n);
    return counter.count;
  }

  it("検収記録の件数(5件と120件)で D1 を使う回数が同じ", async () => {
    const small = await run(SMALL);
    const large = await run(LARGE);
    expect(large - small).toBeLessThanOrEqual(MAX_EXTRA_FOR_CHUNK);
  }, 120000);
});
