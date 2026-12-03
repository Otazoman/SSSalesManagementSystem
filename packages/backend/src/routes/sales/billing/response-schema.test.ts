import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { billingRouter as billingRouterBase } from "./index";
import { billingListResponseSchema, billingDetailSchema } from "shared/sales/billing";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 請求の実際の応答(一覧・詳細)が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const billingRouter = asUserWithScreenPermissions(billingRouterBase, SALES_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-10T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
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
  await db.insert(schema.billingHeaders).values({
    id: "BL-1",
    partnerId: "P-1",
    billingDate: now,
    mode: "PER_TRANSACTION",
    status: "DRAFT",
    totalAmount: 11000,
    taxAmount: 1000,
    reconciledAmount: 0,
    reconciliationStatus: "UNRECONCILED",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
});

async function call(path: string) {
  const ctx = createExecutionContext();
  const res = await billingRouter.request(path, { method: "GET" }, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("請求の応答が shared の定義に合う(検査フラグ on)", () => {
  it("一覧(配列・ページ付き)の応答は billingListResponseSchema に合う", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(billingListResponseSchema, body).success).toBe(true);

    const paged = await call("/?page=1&limit=10");
    expect(paged.status).toBe(200);
    expect(v.safeParse(billingListResponseSchema, await paged.json()).success).toBe(true);
  });

  it("詳細の応答は billingDetailSchema に合う", async () => {
    const res = await call("/BL-1");
    expect(res.status).toBe(200);
    expect(v.safeParse(billingDetailSchema, await res.json()).success).toBe(true);
  });
});
