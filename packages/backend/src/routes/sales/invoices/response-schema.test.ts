import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { salesInvoicesRouter as salesInvoicesRouterBase } from "./index";
import { salesInvoiceListResponseSchema, salesInvoiceDetailSchema } from "shared/sales/invoices";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 売上の実際の応答(一覧・詳細)が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const salesInvoicesRouter = asUserWithScreenPermissions(salesInvoicesRouterBase, SALES_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-10T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "emp001@example.com",
    name: "テスト",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({
    id: "P-1",
    name: "取引先1",
    type: "CUSTOMER",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.salesInvoices).values({
    id: "SI-1",
    partnerId: "P-1",
    invoiceDate: now,
    status: "DRAFT",
    documentType: "SALE",
    totalAmount: 1000,
    taxAmount: 100,
    billingStatus: "UNBILLED",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
  await db.insert(schema.salesInvoiceItems).values({
    id: "SII-1",
    salesInvoiceId: "SI-1",
    itemName: "品目1",
    quantity: 1,
    unitPrice: 1000,
    amount: 1000,
    sortOrder: 0,
  });
});

async function call(path: string) {
  const ctx = createExecutionContext();
  const res = await salesInvoicesRouter.request(path, { method: "GET" }, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("売上の応答が shared の定義に合う(検査フラグ on)", () => {
  it("一覧(配列・ページ付き)の応答は salesInvoiceListResponseSchema に合う", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(salesInvoiceListResponseSchema, body).success).toBe(true);

    const paged = await call("/?page=1&limit=10");
    expect(paged.status).toBe(200);
    expect(v.safeParse(salesInvoiceListResponseSchema, await paged.json()).success).toBe(true);
  });

  it("詳細の応答は salesInvoiceDetailSchema に合う", async () => {
    const res = await call("/SI-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(salesInvoiceDetailSchema, body).success).toBe(true);
  });
});
