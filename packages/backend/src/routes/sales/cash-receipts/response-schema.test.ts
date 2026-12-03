import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { cashReceiptsRouter as cashReceiptsRouterBase } from "./index";
import {
  cashReceiptListResponseSchema,
  cashReceiptRecordSchema,
  registerCashReceiptResponseSchema,
  deleteCashReceiptResponseSchema,
} from "shared/sales/cash-receipts";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { billingPaymentReceiptCancelResponseSchema } from "shared/sales/billing-mutation";
import { cashReceiptLinkResponseSchema } from "shared/sales/cash-receipts";

// TSK-019 段階D(テスト時の検査): 単体入金の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// (link・unlink の応答は、消込の結果をそのまま返すため shared の定義を付けていない)
const cashReceiptsRouter = asUserWithScreenPermissions(cashReceiptsRouterBase, SALES_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-10T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.refunds);
  await db.delete(schema.paymentReceipts);
  await db.delete(schema.cashReceipts);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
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
});

async function call(path: string, method = "GET", body?: unknown) {
  const ctx = createExecutionContext();
  const res = await cashReceiptsRouter.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("単体入金の応答が shared の定義に合う(検査フラグ on)", () => {
  it("一覧・詳細・登録・削除の応答は、それぞれの shared の定義に合う", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(cashReceiptListResponseSchema, await empty.json()).success).toBe(true);

    const reg = await call("/register", "POST", {
      partnerId: "P-1",
      receiptDate: "2026-09-10",
      amount: 5000,
      method: "BANK_TRANSFER",
      memo: null,
    });
    expect(reg.status).toBe(200);
    const regBody = await reg.json();
    expect(v.safeParse(registerCashReceiptResponseSchema, regBody).success).toBe(true);
    const id = (regBody as { id: string }).id;

    const list = await call("/");
    expect(list.status).toBe(200);
    const listBody = await list.json();
    expect(v.safeParse(cashReceiptListResponseSchema, listBody).success).toBe(true);
    expect(listBody).toHaveLength(1);

    const detail = await call(`/${id}`);
    expect(detail.status).toBe(200);
    expect(v.safeParse(cashReceiptRecordSchema, await detail.json()).success).toBe(true);

    const del = await call(`/${id}`, "DELETE");
    expect(del.status).toBe(200);
    expect(v.safeParse(deleteCashReceiptResponseSchema, await del.json()).success).toBe(true);
  });
});

// ---- 単体入金の紐づけ(消込)・紐づけの解除の応答(段階D)。承認 OFF の時と、承認待ちの時の両方を確かめる ----

async function seedIssuedBilling(id: string) {
  await db.insert(schema.billingHeaders).values({
    id,
    partnerId: "P-1",
    billingDate: now,
    mode: "PER_TRANSACTION",
    status: "ISSUED",
    totalAmount: 11000,
    taxAmount: 0,
    reconciledAmount: 0,
    reconciliationStatus: "UNRECONCILED",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
}

async function registerReceipt(amount: number) {
  const reg = await call("/register", "POST", { partnerId: "P-1", receiptDate: "2026-09-10", amount });
  return ((await reg.json()) as { id: string }).id;
}

describe("単体入金の紐づけ・解除の応答が shared の定義に合う(検査フラグ on・段階D)", () => {
  it("POST /:id/link(承認 OFF)と POST /:id/unlink の応答は各スキーマに合う", async () => {
    await seedIssuedBilling("BL-LINK");
    const id = await registerReceipt(11000);
    const linked = await call(`/${id}/link`, "POST", { billingHeaderId: "BL-LINK" });
    expect(linked.status).toBe(200);
    const linkBody = await linked.json();
    expect(v.safeParse(cashReceiptLinkResponseSchema, linkBody).success).toBe(true);
    expect(linkBody).toMatchObject({ reconciliationStatus: "RECONCILED" });

    const unlinked = await call(`/${id}/unlink`, "POST");
    expect(unlinked.status).toBe(200);
    expect(v.safeParse(billingPaymentReceiptCancelResponseSchema, await unlinked.json()).success).toBe(true);
  });

  it("紐づけ・解除が承認待ちになる時(承認 ON)の応答は approvalPending を含み、各スキーマに合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_cash_receipt_approval_enabled: true }));
    await db.insert(schema.roles).values({ id: "approver_cash", name: "approver_cash", createdAt: now }).onConflictDoNothing();
    await db.insert(schema.approvalFlows).values({
      id: "flow_cash", name: "flow_cash", requestType: "sales_billing", minAmount: 0, maxAmount: 999999999, isActive: true,
    }).onConflictDoNothing();
    await db.insert(schema.approvalFlowSteps).values({
      id: "flow_cash-step-1", flowId: "flow_cash", stepOrder: 1, approverRoleId: "approver_cash",
    }).onConflictDoNothing();
    await seedIssuedBilling("BL-LINK-APV");
    const id = await registerReceipt(11000);
    // 承認された入金だけ紐づけできる。承認 ON の紐づけは承認を申請する(approvalPending)
    await db.update(schema.cashReceipts).set({ approvalStatus: "APPROVED" }).where(eq(schema.cashReceipts.id, id));
    const linked = await call(`/${id}/link`, "POST", { billingHeaderId: "BL-LINK-APV" });
    expect(linked.status).toBe(200);
    const linkBody = await linked.json();
    expect(v.safeParse(cashReceiptLinkResponseSchema, linkBody).success).toBe(true);
    expect(linkBody).toMatchObject({ approvalPending: true });
  });
});
