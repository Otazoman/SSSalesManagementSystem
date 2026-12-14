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

// BUG-155: 受注の CSV 取込でも、失注・承認済みでない見積からは受注を作れない(画面の作成と同じ判定・文言)
const db = drizzle(env.DB, { schema });
const now = new Date();

const LOST_MESSAGE = "失注の見積は受注にすることはできません(先に失注を取り消してください)";
const notApprovedMessage = (quoteId: string) => `承認済みではない見積[${quoteId}]からは受注を作れません`;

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

const header = "id,title,partnerId,sourceQuoteId,orderDate,status,totalAmount,taxAmount,itemId,sourceQuoteItemId,quantity,unitPrice";

/** 取込の1行(ヘッダーの見積・明細の見積明細は空でもよい) */
function line(p: {
  id: string;
  partnerId?: string;
  quoteId?: string;
  itemId?: string;
  quoteItemId?: string;
  quantity?: number;
  unitPrice?: number;
}) {
  const partnerId = p.partnerId ?? "P-1";
  return `${p.id},受注,${partnerId},${p.quoteId ?? ""},2026-10-01,DRAFT,1100,100,${p.itemId ?? ""},${p.quoteItemId ?? ""},${p.quantity ?? 1},${p.unitPrice ?? 1000}`;
}

const importCsv = (rows: string[]) =>
  withContext((c) => {
    const service = new SalesOrderCsvService(new SalesOrderRepository(c.env.DB), createTestRequestScope(c.env));
    return service.bulkImportCsv(new File([[header, ...rows].join("\n")], "orders.csv", { type: "text/csv" }));
  });

async function seedQuote(id: string, status: string, lostDate: string | null = null) {
  await db.insert(schema.quotes).values({
    id,
    partnerId: "P-1",
    quoteDate: now,
    status,
    lostDate,
    totalAmount: 1000,
    taxAmount: 100,
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.quoteItems).values({
    id: `${id}-item`,
    quoteId: id,
    itemId: "ITEM-1",
    itemName: "品目1",
    quantity: 1,
    unitPrice: 1000,
    amount: 1000,
    sortOrder: 0,
  });
}

async function seedOrder(id: string, sourceQuoteId: string | null) {
  await db.insert(schema.salesOrders).values({
    id,
    title: "既存の受注",
    partnerId: "P-1",
    sourceQuoteId,
    orderDate: now,
    status: "DRAFT",
    totalAmount: 1100,
    taxAmount: 100,
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
}

async function findOrder(id: string) {
  const rows = await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, id));
  return rows[0] ?? null;
}

beforeEach(async () => {
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.items);
  await db.delete(schema.units);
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
  await db.insert(schema.units).values({ code: "PCS", name: "個", status: "active", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
  await db.insert(schema.items).values({
    id: "ITEM-1",
    name: "品目1",
    baseUnitCode: "PCS",
    isPurchased: true,
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  // 承認機能は OFF(状態は CSV の値どおり)
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
});

afterEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
});

describe("SalesOrderCsvService: BUG-155 見積の状態の確認(取込)", () => {
  it("承認済みの見積を使う受注は取り込める", async () => {
    await seedQuote("Q-OK", "APPROVED");
    await importCsv([line({ id: "O-OK", quoteId: "Q-OK", itemId: "ITEM-1", quoteItemId: "Q-OK-item" })]);

    const order = await findOrder("O-OK");
    expect(order?.sourceQuoteId).toBe("Q-OK");
  });

  it("失注の見積を、ヘッダーの見積番号で指定すると取り込まず、何も書かない", async () => {
    await seedQuote("Q-LOST", "LOST", "2026-11-15");
    await expect(importCsv([line({ id: "O-L1", quoteId: "Q-LOST" })])).rejects.toThrow(`2行目: ${LOST_MESSAGE}`);
    expect(await findOrder("O-L1")).toBeNull();
  });

  it("下書き・承認申請中の見積は、ヘッダーで指定すると取り込まない", async () => {
    await seedQuote("Q-DRAFT", "DRAFT");
    await seedQuote("Q-PENDING", "PENDING_APPROVAL");
    await expect(importCsv([line({ id: "O-D1", quoteId: "Q-DRAFT" })])).rejects.toThrow(notApprovedMessage("Q-DRAFT"));
    await expect(importCsv([line({ id: "O-D2", quoteId: "Q-PENDING" })])).rejects.toThrow(notApprovedMessage("Q-PENDING"));
    expect(await findOrder("O-D1")).toBeNull();
    expect(await findOrder("O-D2")).toBeNull();
  });

  it("失注の見積の明細を、明細の見積明細(sourceQuoteItemId)だけで指定しても取り込まない", async () => {
    await seedQuote("Q-LOST2", "LOST", "2026-11-15");
    await expect(importCsv([line({ id: "O-L2", itemId: "ITEM-1", quoteItemId: "Q-LOST2-item" })])).rejects.toThrow(
      `2行目: ${LOST_MESSAGE}`,
    );
    expect(await findOrder("O-L2")).toBeNull();
  });

  it("誤りが複数あれば、全部を行番号つきで並べて返し、1件も書かない", async () => {
    await seedQuote("Q-LOST3", "LOST", "2026-11-15");
    await seedQuote("Q-DRAFT3", "DRAFT");
    const error = await importCsv([
      line({ id: "O-M1", quoteId: "Q-LOST3" }),
      line({ id: "O-M2", quoteId: "Q-DRAFT3" }),
      line({ id: "O-M3", quoteId: "" }),
    ]).catch((e: Error) => e);
    expect((error as Error).message).toBe(`2行目: ${LOST_MESSAGE}\n3行目: ${notApprovedMessage("Q-DRAFT3")}`);
    expect(await findOrder("O-M1")).toBeNull();
    expect(await findOrder("O-M2")).toBeNull();
    expect(await findOrder("O-M3")).toBeNull();
  });

  it("既に同じ失注の見積に紐づいている受注は、再取込できる(エクスポートした CSV を取り直す)", async () => {
    await seedQuote("Q-LOST4", "LOST", "2026-11-15");
    await seedOrder("O-EX", "Q-LOST4");
    await importCsv([line({ id: "O-EX", quoteId: "Q-LOST4", itemId: "ITEM-1", quoteItemId: "Q-LOST4-item" })]);

    const order = await findOrder("O-EX");
    expect(order?.sourceQuoteId).toBe("Q-LOST4");
  });

  it("既存の受注を、承認済みの見積から失注の見積に付け替える取込は、止める", async () => {
    await seedQuote("Q-OK5", "APPROVED");
    await seedQuote("Q-LOST5", "LOST", "2026-11-15");
    await seedOrder("O-EX5", "Q-OK5");
    await expect(importCsv([line({ id: "O-EX5", quoteId: "Q-LOST5" })])).rejects.toThrow(`2行目: ${LOST_MESSAGE}`);
    expect((await findOrder("O-EX5"))?.sourceQuoteId).toBe("Q-OK5");
  });

  it("取引先が空の行は取り込まないので、その行の見積は確かめない", async () => {
    await seedQuote("Q-LOST6", "LOST", "2026-11-15");
    await importCsv([line({ id: "O-BP", partnerId: "", quoteId: "Q-LOST6" }), line({ id: "O-OK6", quoteId: "" })]);

    expect(await findOrder("O-BP")).toBeNull();
    expect(await findOrder("O-OK6")).not.toBeNull();
  });
});
