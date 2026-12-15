import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema";
import * as logSchema from "../db/audit-schema";
import { salesOrdersRouter } from "./sales/orders/index";
import { productsRouter as productsRouterBase } from "./master/products/index";
import { auditLogsRouter } from "./admin/audit-logs/index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES, SALES_SCREEN_RESOURCES } from "../../test/support/screen-permission";
import { LIST_CSV_MAX_ROWS, listCsvTooManyRowsMessage } from "../platform/csv/csv-writer";

// PERF-14 フェーズ1: 一覧 CSV は 10,000 行(データ行)を超えたら 400 で止まる。
// 伝票は明細と結合した行数で数える(受注は明細 1 行 = CSV 1 行)。

const db = drizzle(env.DB, { schema });
const logDb = drizzle(env.DB_LOG, { schema: logSchema });
const productsRouter = asUserWithScreenPermissions(productsRouterBase, MASTER_SCREEN_RESOURCES);
const salesOrders = asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES);

const now = new Date("2026-12-01T00:00:00+09:00");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

/** 行を 1 文ずつ、perStmt 行ずつの INSERT にして、perBatch 文ずつ db.batch で流す(D1 の変数上限 100 を超えないように) */
async function insertRows<T>(
  database: { batch: (stmts: never) => Promise<unknown> },
  makeInsert: (rows: T[]) => unknown,
  rows: T[],
  perStmt: number,
) {
  const stmts: unknown[] = [];
  for (let i = 0; i < rows.length; i += perStmt) stmts.push(makeInsert(rows.slice(i, i + perStmt)));
  for (let i = 0; i < stmts.length; i += 50) {
    await database.batch(stmts.slice(i, i + 50) as never);
  }
}

async function get(app: { request: (path: string, init: object, e: unknown, ctx: ExecutionContext) => Promise<Response> }, path: string) {
  const ctx = createExecutionContext();
  const res = await app.request(path, {}, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function seedPartnerAndUnit() {
  await db.insert(schema.units).values({ code: "EA", name: "個", ...audit }).onConflictDoNothing();
  await db
    .insert(schema.partners)
    .values({ id: "P-1", name: "得意先1", type: "CUSTOMER", ...audit })
    .onConflictDoNothing();
}

/** 受注 1 件に明細 lineCount 行を付ける */
async function seedSalesOrder(id: string, lineCount: number) {
  await db.insert(schema.salesOrders).values({
    id,
    title: `受注 ${id}`,
    partnerId: "P-1",
    orderDate: now,
    status: "DRAFT",
    totalAmount: 0,
    taxAmount: 0,
    ...audit,
  });
  const lines = Array.from({ length: lineCount }, (_, i) => ({
    id: `${id}-L${String(i + 1).padStart(6, "0")}`,
    salesOrderId: id,
    itemName: "品目",
    quantity: 1,
    unitPrice: 100,
    amount: 100,
    sortOrder: i + 1,
  }));
  await insertRows(
    db as never,
    (rows) => db.insert(schema.salesOrderItems).values(rows),
    lines,
    5,
  );
}

beforeEach(async () => {
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.items);
  await db.delete(schema.stocks);
  await db.delete(schema.itemPrices);
  await logDb.delete(logSchema.auditLogs);
  await seedPartnerAndUnit();
});

describe("PERF-14: 受注 CSV(明細と結合した行数で数える)", () => {
  it("明細行の合計が 10,001 行になると 400 を返し、CSV は返さない", async () => {
    await seedSalesOrder("SO-A", 5000);
    await seedSalesOrder("SO-B", 5001);

    const res = await get(salesOrders, "/csv-download");

    expect(res.status).toBe(400);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.message).toBe(listCsvTooManyRowsMessage());
    expect(res.headers.get("Content-Type")).not.toContain("text/csv");
  });

  it("明細行の合計がちょうど 10,000 行なら 200 で、データ行は 10,000 行", async () => {
    await seedSalesOrder("SO-C", 5000);
    await seedSalesOrder("SO-D", 5000);

    const res = await get(salesOrders, "/csv-download");

    expect(res.status).toBe(200);
    const lines = (await res.text()).split("\n");
    // 1 行目はヘッダー
    expect(lines).toHaveLength(LIST_CSV_MAX_ROWS + 1);
  }, 60_000);
});

describe("PERF-14: 監査ログ CSV", () => {
  it("10,001 行あると 400 を返す", async () => {
    const rows = Array.from({ length: LIST_CSV_MAX_ROWS + 1 }, (_, i) => ({
      id: `log-${String(i).padStart(6, "0")}`,
      userId: "user-001",
      action: "CREATE_UNIT",
      tableName: "master_units",
      recordId: "BOX",
      performedAt: now,
    }));
    await insertRows(
      logDb as never,
      (chunk) => logDb.insert(logSchema.auditLogs).values(chunk),
      rows,
      15,
    );

    const res = await get(auditLogsRouter as never, "/csv-download");

    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toBe(listCsvTooManyRowsMessage());
  }, 60_000);
});

describe("PERF-14: 品目マスタ CSV", () => {
  it("10,001 件あると 400 を返す", async () => {
    const items = Array.from({ length: LIST_CSV_MAX_ROWS + 1 }, (_, i) => ({
      id: `ITEM-${String(i).padStart(6, "0")}`,
      name: `品目${i}`,
      baseUnitCode: "EA",
      ...audit,
    }));
    await insertRows(
      db as never,
      (chunk) => db.insert(schema.items).values(chunk),
      items,
      5,
    );

    const res = await get(productsRouter as never, "/csv-download");

    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toBe(listCsvTooManyRowsMessage());
  }, 120_000);
});
