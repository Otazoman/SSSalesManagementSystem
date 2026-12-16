import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { salesOrdersRouter } from "./index";
import { grantScreenPermissionsToRole, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { signSessionToken } from "../../../platform/auth/session-token";
import { queryCountingEnv } from "../../../../test/support/query-counter";

// BUG-166: 受注の確定(承認申請 → 承認機能OFFで直接APPROVED)の在庫引当で、明細の件数を増やしても
// D1 を使う回数が増えないことを確かめる(以前は明細ごとに在庫の読み・引当・ledgerの書込みを行っていた)。
// 件数 5 と 120 で回数(test/support/query-counter.ts で数える)の差が小さいことを確かめる。

const db = drizzle(env.DB, { schema });
const now = new Date("2026-12-01T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };
const SMALL = 5;
const LARGE = 120;
// 品目の IN 句は fetchInChunks の80件ごとに分けるため、件数によって問い合わせが増えうる。ここでは件数によらず同じ回数にする
// (引当の読み・書きは定数回のため、件数が増えても回数は増えない)
const MAX_EXTRA = 1;

function chunks<T>(rows: T[], size = 5): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

async function clearDb() {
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

async function seed(n: number) {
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
  await db.insert(schema.warehouses).values([{ id: "WH1", name: "本社倉庫", ...audit }]);
  await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "棚A", ...audit });
  await db.insert(schema.partners).values({ id: "partner-1", name: "取引先", creditLimit: 0, ...audit });
  await db.insert(schema.taxCategories).values({ code: "TAX_10", name: "10%標準税率", taxType: "STANDARD", taxRate: 0.1 });

  const items = Array.from({ length: n }, (_, i) => ({
    id: `ITEM-${i}`,
    name: `品目${i}`,
    baseUnitCode: "PCS",
    accountCode: "ACC1",
    ...audit,
  }));
  for (const part of chunks(items)) await db.insert(schema.items).values(part);

  // 在庫は十分にある(全明細が引き当たる)
  const stocks = Array.from({ length: n }, (_, i) => ({
    id: `STOCK-${i}`,
    itemId: `ITEM-${i}`,
    warehouseId: "WH1",
    locationId: "LOC1",
    lotNumber: "NONE",
    accountCode: "ACC1",
    qualityStatus: "NORMAL",
    quantity: 100,
    updatedAt: now,
  }));
  for (const part of chunks(stocks)) await db.insert(schema.stocks).values(part);

  await db.insert(schema.salesOrders).values({
    id: "SO-1",
    partnerId: "partner-1",
    orderDate: now,
    status: "DRAFT",
    ...audit,
  });
  const lines = Array.from({ length: n }, (_, i) => ({
    id: `SOI-${i}`,
    salesOrderId: "SO-1",
    itemId: `ITEM-${i}`,
    inputType: "MASTER",
    quantity: 2,
    unitPrice: 1000,
    amount: 2000,
    sortOrder: i,
    backorderedQuantity: 0,
  }));
  for (const part of chunks(lines)) await db.insert(schema.salesOrderItems).values(part);
}

async function submitForApproval(e: unknown) {
  const token = await signSessionToken(
    { userId: "user-001", employeeNumber: "user-001", name: "テストユーザー", role: "user", deptName: "テスト部署", companyName: "テスト会社", isAuditEnabled: true },
    await env.SESSION_SECRET.get(),
    3600,
  );
  await grantScreenPermissionsToRole("user", SALES_SCREEN_RESOURCES);
  const ctx = createExecutionContext();
  const res = await salesOrdersRouter.request(
    "/SO-1/submit-for-approval",
    { method: "POST", headers: { Cookie: `session_token=${token}`, "Content-Type": "application/json" }, body: "{}" },
    e,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

beforeEach(async () => {
  await clearDb();
});

describe("BUG-166: 受注の確定時の在庫引当(承認申請・承認機能OFF)", () => {
  async function run(n: number) {
    await clearDb();
    await seed(n);
    const counter = queryCountingEnv();
    const res = await submitForApproval(counter.env);
    expect(res.status).toBe(200);
    const order = await db.select().from(schema.salesOrders);
    expect(order[0].status).toBe("APPROVED");
    const reservations = await db.select().from(schema.salesOrderItemReservations);
    expect(reservations).toHaveLength(n);
    const lines = await db.select().from(schema.salesOrderItems);
    expect(lines.every((l) => l.backorderedQuantity === 0)).toBe(true);
    return counter.count;
  }

  it("明細の件数(5件と120件)で D1 を使う回数が同じ", async () => {
    const small = await run(SMALL);
    const large = await run(LARGE);
    expect(large - small).toBeLessThanOrEqual(MAX_EXTRA);
  }, 120000);
});
