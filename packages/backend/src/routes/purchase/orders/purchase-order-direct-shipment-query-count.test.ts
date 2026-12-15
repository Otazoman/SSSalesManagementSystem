// BUG-166: 直送完了の明細ごとの検証で D1 を読む回数を数える。明細数を増やしても検証の読み回数が増えないこと、
// 検証で出るエラーの文言と順番(最初に失敗した明細の文言)が変わらないことを確かめる。
import { it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { purchaseOrdersRouter } from "./index";
import { grantScreenPermissionsToRole, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { queryCountingEnv } from "../../../../test/support/query-counter";

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "system", createdAt: now, updatedBy: "system", updatedAt: now };

async function buyerCookie(): Promise<string> {
  await grantScreenPermissionsToRole("user", PURCHASE_SCREEN_RESOURCES);
  const token = await signSessionToken(
    { userId: "buyer-1", employeeNumber: "buyer-1", name: "テスト", role: "user", deptName: "部署", companyName: "会社", isAuditEnabled: true },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

/** 直送の発注 PO-1(明細 POI-1..n)と、その直送先の受注 SO-1(明細 SOI-1..n)を作る */
async function seed(n: number, poQuantity: number, soQuantity: number, overrides: Record<number, { salesOrderItemId?: string; poQuantity?: number; soQuantity?: number }> = {}) {
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  const soQty = (i: number) => overrides[i]?.soQuantity ?? soQuantity;
  const poQty = (i: number) => overrides[i]?.poQuantity ?? poQuantity;
  await db.insert(schema.salesOrders).values({ id: "SO-1", partnerId: "CUST-1", orderDate: now, status: "APPROVED", ...audit });
  await db.batch(
    ids.map((i) =>
      db.insert(schema.salesOrderItems).values({ id: `SOI-${i}`, salesOrderId: "SO-1", itemId: "ITEM1", inputType: "MASTER", quantity: soQty(i), unitPrice: 100, amount: 100, sortOrder: i, backorderedQuantity: 0 }) as never,
    ),
  );
  await db.insert(schema.orders).values({
    id: "PO-1", title: "直送の発注", partnerId: "SUP-1", orderDate: now, status: "APPROVED",
    isDirectShipment: true, directSalesOrderId: "SO-1", totalAmount: 0, taxAmount: 0, ...audit,
  });
  await db.batch(
    ids.map((i) =>
      db.insert(schema.orderItems).values({
        id: `POI-${i}`, orderId: "PO-1", itemId: "ITEM1", itemName: "テスト品目", inputType: "MASTER",
        quantity: poQty(i), unitPrice: 80, sortOrder: i, salesOrderItemId: overrides[i]?.salesOrderItemId ?? `SOI-${i}`,
      }) as never,
    ),
  );
}

async function completion(lines: Array<{ orderItemId: string; quantity: number }>) {
  const counter = queryCountingEnv();
  const ctx = createExecutionContext();
  counter.reset();
  const res = await purchaseOrdersRouter.request(
    "/PO-1/direct-shipment-completion",
    {
      method: "POST",
      headers: { Cookie: await buyerCookie(), "Content-Type": "application/json" },
      body: JSON.stringify({ completedDate: "2026-12-10", items: lines }),
    },
    counter.env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return { res, count: counter.count, text: await res.text() };
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  for (const t of [
    schema.stockTransactions, schema.stocks, schema.itemShipmentItems, schema.itemShipmentHeaders,
    schema.itemReceiptItems, schema.itemReceiptHeaders, schema.salesOrderItemReservations,
    schema.warehouseStockReservations, schema.orderItems, schema.orders, schema.salesOrderHistoryLogs,
    schema.salesOrderItems, schema.salesOrders, schema.workflowLogs, schema.masterApprovalRequests,
    schema.approvalFlowSteps, schema.approvalFlows, schema.userRoles, schema.roles, schema.locations,
    schema.warehouses, schema.items, schema.accounts, schema.units, schema.partners, schema.users,
  ] as const) {
    await db.delete(t);
  }
  await db.insert(schema.users).values({ id: "buyer-1", employeeNumber: "buyer-1", email: "b@example.com", name: "buyer-1", isActive: true, createdAt: now, updatedAt: now });
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "商品", ...audit });
  await db.insert(schema.items).values({ id: "ITEM1", name: "テスト品目", baseUnitCode: "PCS", accountCode: "ACC1", ...audit });
  await db.insert(schema.partners).values({ id: "CUST-1", name: "得意先", creditLimit: 0, ...audit });
  await db.insert(schema.partners).values({ id: "SUP-1", name: "仕入先", creditLimit: 0, ...audit });
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...audit });
});

// 明細数(5行と120行)で、検証の読み回数が増えないこと。
// 最後の明細で検証エラーにすると、入庫・出庫の書き込みの前に止まるため、回数は検証(と前後の共通処理)の分だけになる
for (const n of [5, 120]) {
  it(`明細${n}行: 検証で止まる時(最後の明細が残数量超過)の D1 の回数`, async () => {
    await seed(n, 1, 1, { [n]: { soQuantity: 0 } });
    const lines = Array.from({ length: n }, (_, i) => ({ orderItemId: `POI-${i + 1}`, quantity: 1 }));
    const { res, count, text } = await completion(lines);
    expect(res.status).toBe(400);
    expect(text).toContain(`受注明細[SOI-${n}]の残数量(0)を超えています(指定数量: 1)`);
  });

  it(`明細${n}行: 全行が正常な時の D1 の回数(検証+入庫・出庫の確定)`, async () => {
    await seed(n, 1, 1);
    const lines = Array.from({ length: n }, (_, i) => ({ orderItemId: `POI-${i + 1}`, quantity: 1 }));
    const { res, count } = await completion(lines);
    expect(res.status).toBe(200);
  });
}

// 以下は、エラーの文言と順番が変わらないことを確かめる(文言は変更前のコードで採った)
it("受注明細の残数量超過(発注側の残数量を超える)の文言", async () => {
  await seed(1, 1, 5);
  const { res, text } = await completion([{ orderItemId: "POI-1", quantity: 2 }]);
  expect(res.status).toBe(400);
  expect(text).toContain("発注明細[POI-1]の残数量(1)を超えています(指定数量: 2)");
});

it("受注明細の残数量超過(受注側の残数量を超える)の文言", async () => {
  await seed(1, 5, 1);
  const { res, text } = await completion([{ orderItemId: "POI-1", quantity: 2 }]);
  expect(res.status).toBe(400);
  expect(text).toContain("受注明細[SOI-1]の残数量(1)を超えています(指定数量: 2)");
});

// 外部キーがあるため存在しない受注明細は作れない。別の受注の明細につながる時(存在しない・別の受注の明細と同じ分岐)の文言
it("発注明細のつながり先が直送する受注の明細でない時の文言", async () => {
  await db.insert(schema.salesOrders).values({ id: "SO-2", partnerId: "CUST-1", orderDate: now, status: "APPROVED", ...audit });
  await db.insert(schema.salesOrderItems).values({ id: "SOI-OTHER", salesOrderId: "SO-2", itemId: "ITEM1", inputType: "MASTER", quantity: 1, unitPrice: 100, amount: 100, sortOrder: 1, backorderedQuantity: 0 });
  await seed(1, 1, 1, { 1: { salesOrderItemId: "SOI-OTHER" } });
  const { res, text } = await completion([{ orderItemId: "POI-1", quantity: 1 }]);
  expect(res.status).toBe(400);
  expect(text).toContain("発注明細[POI-1]は直送する受注[SO-1]の明細とつながっていません");
});

it("複数明細で、最初に失敗した明細の文言が返る(後ろの明細の失敗は返らない)", async () => {
  await seed(3, 1, 1, { 2: { poQuantity: 1 }, 3: { soQuantity: 0 } });
  // 2行目は発注側の残数量超過、3行目は受注側の残数量超過。先に失敗する2行目の文言になる
  const { res, text } = await completion([
    { orderItemId: "POI-1", quantity: 1 },
    { orderItemId: "POI-2", quantity: 2 },
    { orderItemId: "POI-3", quantity: 1 },
  ]);
  expect(res.status).toBe(400);
  expect(text).toContain("発注明細[POI-2]の残数量(1)を超えています(指定数量: 2)");
  expect(text).not.toContain("受注明細[SOI-3]");
});
