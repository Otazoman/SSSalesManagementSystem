import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema";
import * as logSchema from "../db/audit-schema";
import { salesOrdersRouter } from "./sales/orders/index";
import { paymentRouter } from "./purchase/payment/index";
import {
  asUserWithScreenPermissions,
  PURCHASE_SCREEN_RESOURCES,
  SALES_SCREEN_RESOURCES,
} from "../../test/support/screen-permission";

// PERF-14: CSV 出力の監査ログ(EXPORT_*_CSV)に、適用された検索条件(一覧の searchConditions と同じ形)が載る
const logDb = drizzle(env.DB_LOG, { schema: logSchema });

async function get(app: { request: (path: string, init: object, e: unknown, ctx: ExecutionContext) => Promise<Response> }, path: string) {
  const ctx = createExecutionContext();
  const res = await app.request(path, {}, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** 指定した操作の監査ログを1件読み、新しい値(details)を JSON として返す */
async function exportDetails(action: string) {
  const logs = await logDb.select().from(logSchema.auditLogs);
  const entries = logs.filter((log) => log.action === action);
  expect(entries).toHaveLength(1);
  expect(entries[0].recordId).toBe("ALL_RECORDS");
  return JSON.parse(entries[0].newValues ?? "{}") as Record<string, unknown>;
}

beforeEach(async () => {
  await logDb.delete(logSchema.auditLogs);
});

const salesOrders = asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES);
const payments = asUserWithScreenPermissions(paymentRouter, PURCHASE_SCREEN_RESOURCES);

describe("PERF-14: CSV 出力の監査ログに検索条件が載る", () => {
  it("受注: 絞り込み条件だけが searchConditions に載る(page・limit・sort・空の値は載らない)", async () => {
    const res = await get(salesOrders, "/csv-download?partnerId=P-1&status=DRAFT&keyword=&page=1&limit=1&sortBy=id&sortOrder=desc");
    expect(res.status).toBe(200);

    const details = await exportDetails("EXPORT_SALES_ORDERS_CSV");
    expect(details).toEqual({ recordCount: 0, searchConditions: { partnerId: "P-1", status: "DRAFT" } });
  });

  it("受注: 条件が無ければ searchConditions は空のオブジェクト(recordCount は従来どおり)", async () => {
    const res = await get(salesOrders, "/csv-download");
    expect(res.status).toBe(200);

    const details = await exportDetails("EXPORT_SALES_ORDERS_CSV");
    expect(details).toEqual({ recordCount: 0, searchConditions: {} });
  });

  it("支払: 絞り込み条件が searchConditions に載る", async () => {
    const res = await get(payments, "/csv-download?partnerId=P-2");
    expect(res.status).toBe(200);

    const details = await exportDetails("EXPORT_PAYMENT_CSV");
    expect(details).toEqual({ recordCount: 0, searchConditions: { partnerId: "P-2" } });
  });
});
