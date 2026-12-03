import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { purchaseRefundsRouter as purchaseRefundsRouterBase } from "./index";
import { purchaseRefundListResponseSchema, registerPurchaseRefundResponseSchema } from "shared/purchase/refunds";
import * as v from "valibot";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 仕入先からの返金の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const purchaseRefundsRouter = asUserWithScreenPermissions(purchaseRefundsRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };

beforeEach(async () => {
  await db.delete(schema.refunds);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.journalPostingEvents);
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
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", ...audit });
  // 合計がマイナスの支払(払いすぎ 1000 円)。返金は 1000 円まで登録できる
  await db.insert(schema.paymentHeaders).values({
    id: "PM-NEG", partnerId: "P-1", title: "支払", paymentDate: now, mode: "PER_TRANSACTION", status: "ISSUED",
    totalAmount: -1000, taxAmount: 0, reconciledAmount: 0, reconciliationStatus: "UNRECONCILED", ...audit,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await purchaseRefundsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("仕入先からの返金の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerPurchaseRefundResponseSchema に合う", async () => {
    const res = await call("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceType: "PAYMENT", sourceId: "PM-NEG", refundDate: now.toISOString(), amount: 1000 }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerPurchaseRefundResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は purchaseRefundListResponseSchema に合う(0件・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(purchaseRefundListResponseSchema, await empty.json()).success).toBe(true);

    await call("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceType: "PAYMENT", sourceId: "PM-NEG", refundDate: now.toISOString(), amount: 1000 }),
    });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(purchaseRefundListResponseSchema, body).success).toBe(true);
  });
});
