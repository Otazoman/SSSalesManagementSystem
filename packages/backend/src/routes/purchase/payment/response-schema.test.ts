import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { paymentRouter as paymentRouterBase } from "./index";
import { paymentListResponseSchema, paymentDetailResponseSchema } from "shared/purchase/payment";
import * as v from "valibot";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 支払の実際の応答(一覧・詳細)が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const paymentRouter = asUserWithScreenPermissions(paymentRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-10-01T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

beforeEach(async () => {
  await db.delete(schema.paymentDisbursements);
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.paymentHeaders);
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
  await db.insert(schema.partners).values({ id: "P-1", name: "仕入先1", ...audit });
  await db.insert(schema.paymentHeaders).values({
    id: "PM-1",
    partnerId: "P-1",
    title: "支払",
    paymentDate: now,
    mode: "PER_TRANSACTION",
    status: "ISSUED",
    totalAmount: 10000,
    taxAmount: 0,
    reconciledAmount: 0,
    reconciliationStatus: "UNRECONCILED",
    ...audit,
  });
});

async function call(path: string) {
  const ctx = createExecutionContext();
  const res = await paymentRouter.request(path, {}, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("支払の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / (配列)の応答は paymentListResponseSchema に合う", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(paymentListResponseSchema, body).success).toBe(true);
  });

  it("GET / (page・limit 指定)の応答は {data, pagination} として paymentListResponseSchema に合う", async () => {
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(false);
    expect(v.safeParse(paymentListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は paymentDetailResponseSchema に合う", async () => {
    const res = await call("/PM-1");
    expect(res.status).toBe(200);
    expect(v.safeParse(paymentDetailResponseSchema, await res.json()).success).toBe(true);
  });
});
