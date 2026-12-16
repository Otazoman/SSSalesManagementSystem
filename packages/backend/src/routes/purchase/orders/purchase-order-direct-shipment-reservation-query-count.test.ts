// BUG-166: 直送完了の出庫の確定で、受注明細の引当(ledger)・欠品を外す処理も、明細数を増やしても D1 を使う回数が増えないこと、
// 引当が正しく外れることを確かめる。直送完了(completion)の検証は purchase-order-direct-shipment-query-count.test.ts で別に確かめる。
import { it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { purchaseOrdersRouter } from "./index";
import { grantScreenPermissionsToRole, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { queryCountingEnv } from "../../../../test/support/query-counter";

const db = drizzle(env.DB, { schema });
const now = new Date("2026-12-01T00:00:00Z");
const audit = { createdBy: "system", createdAt: now, updatedBy: "system", updatedAt: now };
const SMALL = 5;
const LARGE = 120;
// 件数によらず同じ回数であること(IN 句は1つのバインド変数にまとめているので、分割による増えは無い想定)
const MAX_EXTRA = 1;

async function buyerCookie(): Promise<string> {
  await grantScreenPermissionsToRole("user", PURCHASE_SCREEN_RESOURCES);
  const token = await signSessionToken(
    { userId: "buyer-1", employeeNumber: "buyer-1", name: "テスト", role: "user", deptName: "部署", companyName: "会社", isAuditEnabled: true },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

// 直送の発注 PO-1(明細 POI-1..n)と、その直送先の受注 SO-1(明細 SOI-1..n)。受注明細 i は、
// 偶数番の明細は欠品1(引当の無い分)、奇数番の明細は引当1(ledger 1件・WH1)を持つ
async function seed(n: number) {
  await db.insert(schema.salesOrders).values({ id: "SO-1", partnerId: "CUST-1", orderDate: now, status: "APPROVED", ...audit });
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  await db.batch(
    ids.map((i) =>
      db.insert(schema.salesOrderItems).values({
        id: `SOI-${i}`, salesOrderId: "SO-1", itemId: "ITEM1", inputType: "MASTER", quantity: 1, unitPrice: 100, amount: 100,
        sortOrder: i, backorderedQuantity: i % 2 === 0 ? 1 : 0,
      }) as never,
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
        quantity: 1, unitPrice: 80, sortOrder: i, salesOrderItemId: `SOI-${i}`,
      }) as never,
    ),
  );
  // 引当の記録(ledger)とカウンタ。奇数番の明細の分は、出荷すると消費される
  await db.insert(schema.warehouseStockReservations).values({ itemId: "ITEM1", warehouseId: "WH1", reservedQuantity: n, updatedAt: now });
  // D1 は1文のバインド変数が100個まで。行数が多いので分けて入れる
  const ledgerRows = ids.filter((i) => i % 2 === 1).map((i) => ({
    id: `LED-${i}`, salesOrderItemId: `SOI-${i}`, warehouseId: "WH1", reservedQuantity: 1, createdAt: now, updatedAt: now,
  }));
  for (let i = 0; i < ledgerRows.length; i += 5) {
    await db.insert(schema.salesOrderItemReservations).values(ledgerRows.slice(i, i + 5));
  }
}

async function completion(lines: Array<{ orderItemId: string; quantity: number }>) {
  const counter = queryCountingEnv();
  const ctx = createExecutionContext();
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

async function resetBase() {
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
}

beforeEach(resetBase);

async function run(n: number) {
  await resetBase();
  await seed(n);
  const { res, count } = await completion(Array.from({ length: n }, (_, i) => ({ orderItemId: `POI-${i + 1}`, quantity: 1 })));
  expect(res.status).toBe(200);

  // 偶数番の明細は欠品が先に外れる(引当は残る)。奇数番の明細は引当の記録を消費する
  const orderItems = await db.select().from(schema.salesOrderItems).where(eq(schema.salesOrderItems.salesOrderId, "SO-1"));
  expect(orderItems.every((item) => item.backorderedQuantity === 0)).toBe(true);
  const ledger = await db.select().from(schema.salesOrderItemReservations);
  expect(ledger).toHaveLength(0);
  const counter = await db.select().from(schema.warehouseStockReservations).where(eq(schema.warehouseStockReservations.itemId, "ITEM1"));
  expect(counter[0].reservedQuantity).toBe(n - Math.ceil(n / 2));
  return count;
}

it("直送完了の引当の調整: 明細の件数(5件と120件)で D1 を使う回数が同じ", async () => {
  const small = await run(SMALL);
  const large = await run(LARGE);
  expect(large - small).toBeLessThanOrEqual(MAX_EXTRA);
}, 120000);
