import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { cashDisbursementsRouter as cashDisbursementsRouterBase } from "./index";
import {
  cashDisbursementListResponseSchema,
  cashDisbursementRecordSchema,
  registerCashDisbursementResponseSchema,
} from "shared/purchase/cash-disbursements";
import * as v from "valibot";
import { eq } from "drizzle-orm";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { paymentDisbursementCancelResponseSchema } from "shared/purchase/payment-mutation";
import { cashDisbursementLinkResponseSchema } from "shared/purchase/cash-disbursements";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 単体支払の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const cashDisbursementsRouter = asUserWithScreenPermissions(cashDisbursementsRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };

beforeEach(async () => {
  await db.delete(schema.refunds);
  await db.delete(schema.paymentDisbursements);
  await db.delete(schema.cashDisbursements);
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
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await cashDisbursementsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("単体支払の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerCashDisbursementResponseSchema に合う", async () => {
    const res = await postJson("/register", { partnerId: "P-1", disbursementDate: now.toISOString(), amount: 1000 });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerCashDisbursementResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列・返金の額つき)の応答は cashDisbursementListResponseSchema に合う(0件・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(cashDisbursementListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", { partnerId: "P-1", disbursementDate: now.toISOString(), amount: 1000 });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(cashDisbursementListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は cashDisbursementRecordSchema に合う", async () => {
    const reg = (await (await postJson("/register", { partnerId: "P-1", disbursementDate: now.toISOString(), amount: 1000 })).json()) as {
      id: string;
    };
    const res = await call(`/${reg.id}`);
    expect(res.status).toBe(200);
    expect(v.safeParse(cashDisbursementRecordSchema, await res.json()).success).toBe(true);
  });
});

// 段階D: 単体支払の紐づけ・解除・削除の応答を、検査フラグ on で確かめる(承認機能 OFF の時の各分岐)
describe("単体支払の紐づけ・解除・削除の応答が shared の定義に合う(検査フラグ on)", () => {
  async function registerCashDisbursement(amount = 1000): Promise<string> {
    const res = await postJson("/register", { partnerId: "P-1", disbursementDate: now.toISOString(), amount });
    expect(res.status).toBe(200);
    return ((await res.json()) as { id: string }).id;
  }

  async function seedPayment(id: string, totalAmount: number) {
    await db.insert(schema.paymentHeaders).values({
      id,
      partnerId: "P-1",
      title: "支払",
      paymentDate: now,
      mode: "PER_TRANSACTION",
      status: "ISSUED",
      totalAmount,
      taxAmount: 0,
      reconciledAmount: 0,
      reconciliationStatus: "UNRECONCILED",
      ...audit,
    });
  }

  it("POST /:id/link(支払へ紐づけて消込)の応答は cashDisbursementLinkResponseSchema に合う", async () => {
    await seedPayment("PM-1", 5000);
    const id = await registerCashDisbursement(1000);
    const res = await postJson(`/${id}/link`, { paymentHeaderId: "PM-1" });
    expect(res.status).toBe(200);
    expect(v.safeParse(cashDisbursementLinkResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/unlink(紐づけの解除・承認 OFF)の応答は paymentDisbursementCancelResponseSchema に合う", async () => {
    await seedPayment("PM-1", 5000);
    const id = await registerCashDisbursement(1000);
    expect((await postJson(`/${id}/link`, { paymentHeaderId: "PM-1" })).status).toBe(200);
    const res = await call(`/${id}/unlink`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(paymentDisbursementCancelResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/unlink(消込が無い紐づけ=差戻し後の状態)の応答は paymentDisbursementCancelResponseSchema に合う", async () => {
    await seedPayment("PM-1", 5000);
    const id = await registerCashDisbursement(1000);
    // 支払消込が無いまま LINKED で残っている状態(差戻しで消込だけ戻った後の状態)を作る
    await db
      .update(schema.cashDisbursements)
      .set({ status: "LINKED", paymentHeaderId: "PM-1", linkedAt: now })
      .where(eq(schema.cashDisbursements.id, id));
    const res = await call(`/${id}/unlink`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(paymentDisbursementCancelResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id(未紐づけの単体支払の削除)の応答は successMessageResponseSchema に合う", async () => {
    const id = await registerCashDisbursement(1000);
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  // 承認(支払消込の承認)が ON の時の分岐: 登録は申請中、紐づけは承認待ち、紐づけの解除は取消の承認の申請
  async function enableCashApproval() {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_payment_disbursement_approval_enabled: true }));
    await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
    await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", isActive: true, createdAt: now, updatedAt: now });
    await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
    for (const requestType of ["purchase_cash_disbursements", "purchase_payment"]) {
      await db.insert(schema.approvalFlows).values({ id: `flow-${requestType}`, name: `flow-${requestType}`, requestType, minAmount: 0, maxAmount: 999999999, isActive: true });
      await db.insert(schema.approvalFlowSteps).values({ id: `flow-${requestType}-step-1`, flowId: `flow-${requestType}`, stepOrder: 1, approverRoleId: "approver_role" });
    }
  }

  it("POST /register(承認 ON で承認を申請)の応答は registerCashDisbursementResponseSchema に合う", async () => {
    await enableCashApproval();
    const res = await postJson("/register", { partnerId: "P-1", disbursementDate: now.toISOString(), amount: 1000 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(registerCashDisbursementResponseSchema, body).success).toBe(true);
    expect(body).not.toHaveProperty("journalPosted");
  });

  it("POST /:id/link(承認 ON で消込は承認待ち)の応答は cashDisbursementLinkResponseSchema に合う", async () => {
    await db.insert(schema.paymentHeaders).values({
      id: "PM-LA", partnerId: "P-1", title: "支払", paymentDate: now, mode: "PER_TRANSACTION", status: "ISSUED",
      totalAmount: 5000, taxAmount: 0, reconciledAmount: 0, reconciliationStatus: "UNRECONCILED", ...audit,
    });
    const id = await registerCashDisbursement(1000);
    await enableCashApproval();
    const res = await postJson(`/${id}/link`, { paymentHeaderId: "PM-LA" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(cashDisbursementLinkResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ approvalPending: true });
  });

  it("POST /:id/unlink(承認 ON で紐づけの解除は取消の承認を申請)の応答は paymentDisbursementCancelResponseSchema に合う", async () => {
    await db.insert(schema.paymentHeaders).values({
      id: "PM-UA", partnerId: "P-1", title: "支払", paymentDate: now, mode: "PER_TRANSACTION", status: "ISSUED",
      totalAmount: 5000, taxAmount: 0, reconciledAmount: 0, reconciliationStatus: "UNRECONCILED", ...audit,
    });
    const id = await registerCashDisbursement(1000);
    expect((await postJson(`/${id}/link`, { paymentHeaderId: "PM-UA" })).status).toBe(200);
    await enableCashApproval();
    const res = await call(`/${id}/unlink`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(paymentDisbursementCancelResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ approvalPending: true });
  });
});

// 19-13(0円の紐づけ): 返金で残りが0円になった単体支払は、支払へ紐づけできない(販売の単体入金と同じ判定・文言の形)
describe("全額の返金を受けた単体支払は、支払へ紐づけできない", () => {
  it("返金で残りが0円の単体支払は紐づけを400で断り、未紐づけのまま残る", async () => {
    await db.insert(schema.paymentHeaders).values({
      id: "PM-1",
      partnerId: "P-1",
      title: "支払",
      paymentDate: now,
      mode: "PER_TRANSACTION",
      status: "ISSUED",
      totalAmount: 5000,
      taxAmount: 0,
      reconciledAmount: 0,
      reconciliationStatus: "UNRECONCILED",
      ...audit,
    });
    const reg = await postJson("/register", { partnerId: "P-1", disbursementDate: now.toISOString(), amount: 1000 });
    expect(reg.status).toBe(200);
    const id = ((await reg.json()) as { id: string }).id;
    await db.insert(schema.refunds).values({
      id: "RF-1",
      direction: "FROM_SUPPLIER",
      partnerId: "P-1",
      refundDate: now,
      amount: 1000,
      method: "BANK_TRANSFER",
      sourceType: "CASH_DISBURSEMENT",
      sourceId: id,
      approvalStatus: "APPROVED",
      ...audit,
    });

    const res = await postJson(`/${id}/link`, { paymentHeaderId: "PM-1" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ message: "全額の返金を受けた単体支払は、支払へ紐づけできません" });
    const after = (await (await call(`/${id}`)).json()) as { status: string; paymentHeaderId: string | null };
    expect(after).toMatchObject({ status: "UNLINKED", paymentHeaderId: null });
  });
});

// BUG-161: 一覧が120件でも、返金額が正しい行に付く(件数が多くても、D1 の変数の上限に当たらない)
describe("BUG-161: 単体支払の一覧が120件でも返金額が正しい行に付く", () => {
  it("120件の単体支払の一覧で、返金額(承認済・申請中の合計。差戻しは除く)が各行に正しく付く", async () => {
    const N = 120;
    const disbursementRows = Array.from({ length: N }, (_, i) => ({
      id: `CD-B161-${i + 1}`,
      partnerId: "P-1",
      disbursementDate: now,
      amount: (i + 1) * 100,
      method: "BANK_TRANSFER",
      status: "UNLINKED",
      approvalStatus: "APPROVED",
      ...audit,
    }));
    // 返金: 各支払に承認済みの返金(金額=番号×10)。10件ごとに申請中の返金(+1)、7件ごとに差戻しの返金(数えない)
    const refundRows = [
      ...Array.from({ length: N }, (_, i) => ({ id: `RF-B161-${i + 1}`, sourceId: `CD-B161-${i + 1}`, amount: (i + 1) * 10, approvalStatus: "APPROVED" })),
      ...Array.from({ length: N }, (_, i) => i + 1)
        .filter((n) => n % 10 === 0)
        .map((n) => ({ id: `RF-B161-P${n}`, sourceId: `CD-B161-${n}`, amount: 1, approvalStatus: "PENDING" })),
      ...Array.from({ length: N }, (_, i) => i + 1)
        .filter((n) => n % 7 === 0)
        .map((n) => ({ id: `RF-B161-R${n}`, sourceId: `CD-B161-${n}`, amount: 999, approvalStatus: "REMANDED" })),
    ];
    // D1 は1文のバインド変数が100個までのため、5件ずつに分けて登録する
    for (let i = 0; i < disbursementRows.length; i += 5) {
      await db.insert(schema.cashDisbursements).values(disbursementRows.slice(i, i + 5));
    }
    for (let i = 0; i < refundRows.length; i += 5) {
      await db.insert(schema.refunds).values(
        refundRows.slice(i, i + 5).map((r) => ({
          ...r,
          direction: "FROM_SUPPLIER",
          partnerId: "P-1",
          refundDate: now,
          method: "BANK_TRANSFER",
          sourceType: "CASH_DISBURSEMENT",
          ...audit,
        })),
      );
    }

    const res = await call("/");
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<{ id: string; refundedAmount: number }>;
    expect(list).toHaveLength(N);
    for (const row of list) {
      const n = Number(row.id.replace("CD-B161-", ""));
      expect(row.refundedAmount, row.id).toBe(n * 10 + (n % 10 === 0 ? 1 : 0));
    }
  });
});
