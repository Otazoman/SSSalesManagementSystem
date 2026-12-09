import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { Env } from "../../../types/env";
import { SalesOrderRepository } from "./sales-order.repository";
import { SalesOrderCsvService } from "./sales-order-csv.service";
import type { AppContext } from "../../../platform/http/app-context";
import { createTestRequestScope } from "../../../platform/http/request-scope.test-helper";

// TSK-023: 承認機能が有効な間の受注の CSV 取込は、状態を下書きに固定し、下書き以外の既存の受注は上書きしない
const db = drizzle(env.DB, { schema });
const now = new Date();

async function withContext<T>(fn: (c: AppContext) => Promise<T>): Promise<T> {
  const app = new Hono<{ Bindings: Env }>();
  let result!: T;
  let caughtError: unknown;
  app.get("/run", async (c) => {
    try {
      result = await fn(c);
    } catch (err) {
      caughtError = err;
    }
    return c.json({});
  });
  const ctx = createExecutionContext();
  await app.request("/run", {}, env, ctx);
  await waitOnExecutionContext(ctx);
  if (caughtError) throw caughtError;
  return result;
}

const header = "id,title,partnerId,orderDate,status,totalAmount,taxAmount";
const importCsv = (rows: string[]) =>
  withContext((c) => {
    const service = new SalesOrderCsvService(new SalesOrderRepository(c.env.DB), createTestRequestScope(c.env));
    return service.bulkImportCsv(new File([[header, ...rows].join("\n")], "orders.csv", { type: "text/csv" }));
  });

async function seedOrder(id: string, status: string, title: string) {
  await db.insert(schema.salesOrders).values({
    id,
    title,
    partnerId: "P-1",
    orderDate: now,
    status,
    totalAmount: 1100,
    taxAmount: 100,
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
}

beforeEach(async () => {
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({
    id: "P-1",
    name: "取引先1",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_sales_order_approval_enabled: true }));
});

afterEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
});

describe("SalesOrderCsvService: TSK-023 承認機能が有効な間の取込", () => {
  it("新規の受注は CSV の状態(APPROVED)によらず下書きで取り込み、在庫の引当の対象にもしない", async () => {
    const result = await importCsv(["O-AP-NEW,受注A,P-1,2026-10-01,APPROVED,1100,100"]);
    expect(result.message).toContain("1件を下書きで取り込みました");
    expect(result.reservationPendingOrderIds).toEqual([]);

    const rows = await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, "O-AP-NEW"));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("DRAFT");
  });

  it("既存の下書きの受注は CSV で上書きできる(状態は下書きのまま)", async () => {
    await seedOrder("O-AP-DRAFT", "DRAFT", "旧件名");

    await importCsv(["O-AP-DRAFT,新件名,P-1,2026-10-01,APPROVED,1100,100"]);

    const rows = await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, "O-AP-DRAFT"));
    expect(rows[0].title).toBe("新件名");
    expect(rows[0].status).toBe("DRAFT");
  });

  it("承認済みの既存の受注が1行でもあれば 400 相当のエラーにし、他の行も書き込まない", async () => {
    await seedOrder("O-AP-DONE", "APPROVED", "承認済み受注");

    await expect(
      importCsv([
        "O-AP-NEW2,受注B,P-1,2026-10-01,DRAFT,1100,100",
        "O-AP-DONE,変更後,P-1,2026-10-01,DRAFT,1100,100",
      ]),
    ).rejects.toThrow("3行目: 受注「O-AP-DONE」は承認済みのため、承認機能が有効な間は CSV で上書きできません");

    expect(await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, "O-AP-NEW2"))).toHaveLength(0);
    const existing = await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, "O-AP-DONE"));
    expect(existing[0].title).toBe("承認済み受注");
    expect(existing[0].status).toBe("APPROVED");
  });
});

// 取引先が空の行は、その受注を取り込まずに行番号と受注IDを報告する(承認機能が有効な間の文言の後ろに付く)
describe("SalesOrderCsvService: 取引先が空の行の取込(飛ばして報告する)", () => {
  it("取引先が空の受注は取り込まず、行番号と受注IDを報告し、他の受注は取り込む", async () => {
    const result = await importCsv([
      "O-BP-1,受注1,P-1,2026-10-01,DRAFT,1100,100",
      "O-BP-2,受注2,,2026-10-01,DRAFT,1100,100",
    ]);
    expect(result.message).toBe(
      "承認機能が有効なため、1件を下書きで取り込みました。画面から承認を申請してください。取引先が空のため取り込まなかった行: 3行目(O-BP-2)",
    );
    expect(await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, "O-BP-2"))).toHaveLength(0);
    expect(await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, "O-BP-1"))).toHaveLength(1);
  });
});
