import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { count } from "drizzle-orm";
import * as schema from "../../db/schema";
import { quotesRouter as quotesRouterBase } from "./quotes/index";
import { salesOrdersRouter as salesOrdersRouterBase } from "./orders/index";
import { salesInvoicesRouter as salesInvoicesRouterBase } from "./invoices/index";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../test/support/screen-permission";

// 取引先(partner)は必須。未指定・空欄で保存すると、D1 の NOT NULL 制約で 500 になっていた。
// 入力チェック(Valibot)の段階で 400 と日本語の文言を返し、何も書き込まないことを確かめる。
const PARTNER_REQUIRED_MESSAGE = "取引先を選択してください";

const quotesRouter = asUserWithScreenPermissions(quotesRouterBase, SALES_SCREEN_RESOURCES);
const salesOrdersRouter = asUserWithScreenPermissions(salesOrdersRouterBase, SALES_SCREEN_RESOURCES);
const salesInvoicesRouter = asUserWithScreenPermissions(salesInvoicesRouterBase, SALES_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);

  const now = new Date();
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  }).onConflictDoNothing();
});

async function callRegister(router: typeof quotesRouter | typeof salesOrdersRouter | typeof salesInvoicesRouter, path: string, field: string, payload: unknown) {
  const formData = new FormData();
  formData.append(field, JSON.stringify(payload));
  const ctx = createExecutionContext();
  const res = await router.request(path, { method: "POST", body: formData }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function callUpdate(router: typeof quotesRouter | typeof salesOrdersRouter | typeof salesInvoicesRouter, id: string, field: string, payload: unknown) {
  const formData = new FormData();
  formData.append(field, JSON.stringify(payload));
  const ctx = createExecutionContext();
  const res = await router.request(`/${id}`, { method: "PUT", body: formData }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const EMPTY_PARTNER_CASES: Array<[string, Record<string, unknown>]> = [
  ["未指定(キーなし)", {}],
  ["空文字", { partnerId: "" }],
  ["空白のみ", { partnerId: "   " }],
];

describe("見積: 取引先が未指定・空欄なら 400(登録・修正とも書き込まない)", () => {
  for (const [label, partial] of EMPTY_PARTNER_CASES) {
    it(`登録: ${label}`, async () => {
      const res = await callRegister(quotesRouter, "/register", "quoteData", {
        title: "テスト見積",
        quoteDate: "2026-12-04",
        totalAmount: 0,
        taxAmount: 0,
        items: [],
        ...partial,
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      const [row] = await db.select({ n: count() }).from(schema.quotes);
      expect(row.n).toBe(0);
    });

    it(`修正: ${label}`, async () => {
      const res = await callUpdate(quotesRouter, "QT-1", "quoteData", {
        quoteDate: "2026-12-04",
        items: [],
        ...partial,
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { message: string };
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      const [row] = await db.select({ n: count() }).from(schema.quotes);
      expect(row.n).toBe(0);
    });
  }
});

describe("受注: 取引先が未指定・空欄なら 400(登録・修正とも書き込まない)", () => {
  for (const [label, partial] of EMPTY_PARTNER_CASES) {
    it(`登録: ${label}`, async () => {
      const res = await callRegister(salesOrdersRouter, "/register", "orderData", {
        title: "テスト受注",
        orderDate: "2026-12-04",
        totalAmount: 0,
        taxAmount: 0,
        items: [],
        ...partial,
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      const [row] = await db.select({ n: count() }).from(schema.salesOrders);
      expect(row.n).toBe(0);
    });

    it(`修正: ${label}`, async () => {
      const res = await callUpdate(salesOrdersRouter, "SO-1", "orderData", {
        orderDate: "2026-12-04",
        items: [],
        ...partial,
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { message: string };
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      const [row] = await db.select({ n: count() }).from(schema.salesOrders);
      expect(row.n).toBe(0);
    });
  }
});

describe("売上: 取引先が未指定・空欄なら 400(登録・修正とも書き込まない)", () => {
  for (const [label, partial] of EMPTY_PARTNER_CASES) {
    it(`登録: ${label}`, async () => {
      const res = await callRegister(salesInvoicesRouter, "/register", "invoiceData", {
        title: "テスト売上",
        invoiceDate: "2026-12-04",
        totalAmount: 0,
        taxAmount: 0,
        items: [],
        ...partial,
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      const [row] = await db.select({ n: count() }).from(schema.salesInvoices);
      expect(row.n).toBe(0);
    });

    it(`修正: ${label}`, async () => {
      const res = await callUpdate(salesInvoicesRouter, "SI-1", "invoiceData", {
        invoiceDate: "2026-12-04",
        items: [],
        ...partial,
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { message: string };
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      const [row] = await db.select({ n: count() }).from(schema.salesInvoices);
      expect(row.n).toBe(0);
    });
  }
});
