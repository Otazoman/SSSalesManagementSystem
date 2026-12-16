// BUG-164: 受注とつながる発注の明細が100行を超える場合の「回答納期の反映」(受注明細の納期へ)の確認。
// 件数5と120で、発注明細の回答納期を入れ、受注明細の納期が全行で更新されること(総件数・日付)を確かめる。
import { describe, it, expect, beforeAll } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { purchaseOrdersRouter } from "./index";
import { grantScreenPermissionsToRole, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

const db = drizzle(env.DB, { schema });
const now = new Date("2026-12-01T00:00:00Z");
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

async function updateDeliveryDates(payload: unknown) {
  const ctx = createExecutionContext();
  const res = await purchaseOrdersRouter.request(
    "/PO-DD/delivery-dates",
    { method: "PUT", headers: { Cookie: await buyerCookie(), "Content-Type": "application/json" }, body: JSON.stringify(payload) },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

// 行数が多いと1文の変数が上限を超えるため、投入は1行ずつの文を batch にまとめる(50行ずつ)
async function insertAll(table: any, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 50) {
    await db.batch(rows.slice(i, i + 50).map((r) => db.insert(table).values(r as any)) as any);
  }
}

async function seed(n: number) {
  for (const t of [
    schema.orderItems,
    schema.orders,
    schema.salesOrderItems,
    schema.salesOrders,
    schema.items,
    schema.accounts,
    schema.units,
    schema.partners,
    schema.users,
  ] as const) {
    await db.delete(t);
  }
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.insert(schema.users).values({ id: "buyer-1", employeeNumber: "buyer-1", email: "b@example.com", name: "buyer-1", isActive: true, createdAt: now, updatedAt: now });
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "商品", ...audit });
  await db.insert(schema.partners).values([
    { id: "CUST-1", name: "得意先", creditLimit: 0, ...audit },
    { id: "SUP-1", name: "仕入先", creditLimit: 0, ...audit },
  ]);
  // 品目も別々にする(品目ごとに ID が違う)
  await insertAll(
    schema.items,
    Array.from({ length: n }, (_, i) => ({ id: `ITM-${i + 1}`, name: `品目${i + 1}`, baseUnitCode: "PCS", accountCode: "ACC1", ...audit })),
  );
  await db.insert(schema.salesOrders).values({ id: "SO-DD", partnerId: "CUST-1", orderDate: now, status: "APPROVED", ...audit });
  await insertAll(
    schema.salesOrderItems,
    Array.from({ length: n }, (_, i) => ({ id: `SOI-${i + 1}`, salesOrderId: "SO-DD", itemId: `ITM-${i + 1}`, inputType: "MASTER", quantity: 1, unitPrice: 100, amount: 100, sortOrder: i, backorderedQuantity: 0, deliveryDate: "2026-12-01" })),
  );
  await db.insert(schema.orders).values({ id: "PO-DD", title: "回答納期の確認", partnerId: "SUP-1", orderDate: now, status: "APPROVED", totalAmount: 0, taxAmount: 0, ...audit });
  await insertAll(
    schema.orderItems,
    Array.from({ length: n }, (_, i) => ({ id: `POI-${i + 1}`, orderId: "PO-DD", itemId: `ITM-${i + 1}`, itemName: `品目${i + 1}`, inputType: "MASTER", quantity: 1, unitPrice: 80, sortOrder: i, salesOrderItemId: `SOI-${i + 1}` })),
  );
}

async function soDates(n: number) {
  const rows = await db.select({ id: schema.salesOrderItems.id, deliveryDate: schema.salesOrderItems.deliveryDate }).from(schema.salesOrderItems).where(eq(schema.salesOrderItems.salesOrderId, "SO-DD"));
  expect(rows).toHaveLength(n);
  return rows;
}

for (const n of [5, 120]) {
  describe(`回答納期の反映 明細${n}行`, () => {
    beforeAll(async () => {
      await seed(n);
    });

    it(`発注${n}行の回答納期を入れる(反映: 同じ日付)→ 発注の明細${n}行とも回答納期・受注明細${n}行とも納期が更新される`, async () => {
      const items = Array.from({ length: n }, (_, i) => ({ id: `POI-${i + 1}`, answeredDeliveryDate: "2026-11-10" }));
      const res = await updateDeliveryDates({ items, deliveryDateReflection: { mode: "SAME" } });
      expect(res.status, await res.clone().text()).toBe(200);
      const poItems = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, "PO-DD"));
      expect(poItems).toHaveLength(n);
      expect(poItems.every((r) => r.answeredDeliveryDate === "2026-11-10")).toBe(true);
      const so = await soDates(n);
      expect(so.every((r) => r.deliveryDate === "2026-11-10")).toBe(true);
    });

    it(`発注${n}行の回答納期を入れる(反映: 5日加算)→ 受注明細${n}行とも納期が加算後の日付になる`, async () => {
      const items = Array.from({ length: n }, (_, i) => ({ id: `POI-${i + 1}`, answeredDeliveryDate: "2026-11-28" }));
      const res = await updateDeliveryDates({ items, deliveryDateReflection: { mode: "ADD_DAYS", addDays: 5 } });
      expect(res.status, await res.clone().text()).toBe(200);
      const so = await soDates(n);
      expect(so.every((r) => r.deliveryDate === "2026-12-03")).toBe(true);
    });

    it(`発注${n}行の回答納期を入れる(反映: なし)→ 受注明細の納期は変わらない`, async () => {
      const items = Array.from({ length: n }, (_, i) => ({ id: `POI-${i + 1}`, answeredDeliveryDate: "2026-11-01" }));
      const res = await updateDeliveryDates({ items, deliveryDateReflection: { mode: "NONE" } });
      expect(res.status, await res.clone().text()).toBe(200);
      const so = await soDates(n);
      expect(so.every((r) => r.deliveryDate === "2026-12-03")).toBe(true);
    });
  });
}
