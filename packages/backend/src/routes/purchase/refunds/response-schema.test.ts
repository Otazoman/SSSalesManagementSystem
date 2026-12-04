import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { purchaseRefundsRouter as purchaseRefundsRouterBase } from "./index";
import { purchaseRefundListResponseSchema, registerPurchaseRefundResponseSchema } from "shared/purchase/refunds";
import * as v from "valibot";
import { successMessageResponseSchema } from "shared/validation/success-message";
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
  await db.delete(schema.workflowLogs);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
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

describe("仕入先からの返金の削除の応答が shared の定義に合う(検査フラグ on)", () => {
  it("DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    const registered = await call("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceType: "PAYMENT", sourceId: "PM-NEG", refundDate: now.toISOString(), amount: 1000 }),
    });
    expect(registered.status).toBe(200);
    const { id } = (await registered.json()) as { id: string };
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("仕入先からの返金の登録(承認 ON)の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register(承認 ON で承認を申請・仕訳はまだ無い)の応答は registerPurchaseRefundResponseSchema に合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_payment_disbursement_approval_enabled: true }));
    await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
    await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", isActive: true, createdAt: now, updatedAt: now });
    await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
    for (const requestType of ["purchase_refunds", "purchase_payment"]) {
      await db.insert(schema.approvalFlows).values({ id: `flow-${requestType}`, name: `flow-${requestType}`, requestType, minAmount: 0, maxAmount: 999999999, isActive: true });
      await db.insert(schema.approvalFlowSteps).values({ id: `flow-${requestType}-step-1`, flowId: `flow-${requestType}`, stepOrder: 1, approverRoleId: "approver_role" });
    }
    const res = await call("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceType: "PAYMENT", sourceId: "PM-NEG", refundDate: now.toISOString(), amount: 1000 }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(registerPurchaseRefundResponseSchema, body).success).toBe(true);
    expect(body).not.toHaveProperty("journalPosted");
  });
});
