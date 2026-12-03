import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import { signSessionToken } from "../../platform/auth/session-token";
import type { Env } from "../../types/env";
import { billingRouter } from "../../routes/sales/billing/index";
import { cashReceiptsRouter } from "../../routes/sales/cash-receipts/index";
import { paymentRouter } from "../../routes/purchase/payment/index";
import { WorkflowTasksService } from "../../routes/workflow/workflow-tasks/workflow-tasks.service";
import { listUnpostedJournalSources } from "../../platform/journal/journal-sources";
import { grantScreenPermissionsToRole, BUSINESS_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { respondError } from "../../platform/http/error-handler";
import { createRequestScope } from "../../platform/http/request-scope";
import { resolveOperatorEmployeeNumber } from "../../platform/repository/fallback-operator";
import { createDb } from "../../platform/db/create-db";

// REQ-030 手順2: 誤入力の訂正(入金消込・支払消込の取消、支払の削除、単体入金の紐づけの解除)。
// 承認機能が無効ならすぐに取り消し、有効なら取消の承認を申請する(申請中は取消申請中で、消込額には数え、仕訳の候補には出さない)。
// 既に仕訳にした消込は取り消せない。ヘルパーは reconciliation-approval.test.ts(REQ-018)と同じ形(複製)

const db = drizzle(env.DB, { schema });
const now = new Date();

async function cookieOf(userId: string): Promise<string> {
  // TSK-008: 書き込みの API は画面の権限を確かめるため、cookie のロールに業務の画面の権限を付ける
  await grantScreenPermissionsToRole("user", BUSINESS_SCREEN_RESOURCES);
  const token = await signSessionToken(
    { userId, employeeNumber: userId, name: "テスト", role: "user", deptName: "部署", companyName: "会社", isAuditEnabled: true },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

async function call(router: Hono<any>, path: string, init: RequestInit = {}, userId = "applicant-1") {
  const ctx = createExecutionContext();
  const headers: Record<string, string> = { Cookie: await cookieOf(userId) };
  if (typeof init.body === "string") headers["Content-Type"] = "application/json";
  const res = await router.request(path, { ...init, headers }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
const post = (router: Hono<any>, path: string, body: unknown) => call(router, path, { method: "POST", body: JSON.stringify(body) });
const del = (router: Hono<any>, path: string) => call(router, path, { method: "DELETE" });

function workflowApp() {
  const app = new Hono<{ Bindings: Env }>();
  // 本番の承認の API(routes/workflow/workflow-tasks)と同じく、業務のエラーは 400 などで返す
  app.onError((err, c) => respondError(c, err));
  app.post("/approve", async (c) => c.json(await WorkflowTasksService.approveTask(createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))), db, await c.req.json())));
  app.post("/remand", async (c) => c.json(await WorkflowTasksService.remandTask(createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))), db, await c.req.json())));
  return app;
}

async function decide(action: "approve" | "remand", targetId: string, expectedStatus = 200) {
  const [request] = await db
    .select()
    .from(schema.masterApprovalRequests)
    .where(and(eq(schema.masterApprovalRequests.targetId, targetId), eq(schema.masterApprovalRequests.status, "PENDING")));
  expect(request, `${targetId} の承認待ちの申請が無い`).toBeDefined();
  const [log] = await db
    .select()
    .from(schema.workflowLogs)
    .where(and(eq(schema.workflowLogs.requestId, request.id), eq(schema.workflowLogs.status, "PENDING")));
  const ctx = createExecutionContext();
  const res = await workflowApp().request(
    `/${action}`,
    {
      method: "POST",
      headers: { Cookie: await cookieOf("approver-1"), "Content-Type": "application/json" },
      body: JSON.stringify({ logId: log.id, requestId: request.id, userId: "approver-1" }),
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(expectedStatus);
  return request;
}

async function enable(config: Record<string, boolean>) {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify(config));
}

// BUG-103: 承認フローはメニュー単位(入金は請求管理、支払の消込は支払管理)。documentKind で伝票の種類ごとに分ける
async function seedFlow(requestType: string, documentKind?: string) {
  const id = `flow-${requestType}-${documentKind ?? "all"}`;
  await db.insert(schema.approvalFlows).values({
    id, name: id, requestType, minAmount: 0, maxAmount: 999999999, isActive: true,
    ...(documentKind ? { matchField: "documentKind", matchValue: documentKind } : {}),
  });
  await db.insert(schema.approvalFlowSteps).values({ id: `step-${id}`, flowId: id, stepOrder: 1, approverRoleId: "approver_role" });
}

const audit = { createdBy: "applicant-1", createdAt: now, updatedBy: "applicant-1", updatedAt: now };

async function seedBilling(id: string, totalAmount = 10000) {
  await db.insert(schema.billingHeaders).values({
    id, partnerId: "P-1", title: "請求", billingDate: now, mode: "PER_TRANSACTION", status: "ISSUED",
    totalAmount, taxAmount: 0, reconciledAmount: 0, reconciliationStatus: "UNRECONCILED", ...audit,
  });
}

async function seedPayment(id: string, totalAmount = 10000) {
  await db.insert(schema.paymentHeaders).values({
    id, partnerId: "P-1", title: "支払", paymentDate: now, mode: "PER_TRANSACTION", status: "ISSUED",
    totalAmount, taxAmount: 0, reconciledAmount: 0, reconciliationStatus: "UNRECONCILED", ...audit,
  });
}

const billingOf = async (id: string) => (await db.select().from(schema.billingHeaders).where(eq(schema.billingHeaders.id, id)))[0];
const paymentOf = async (id: string) => (await db.select().from(schema.paymentHeaders).where(eq(schema.paymentHeaders.id, id)))[0];
const receiptsOf = (billingHeaderId: string) =>
  db.select().from(schema.paymentReceipts).where(eq(schema.paymentReceipts.billingHeaderId, billingHeaderId));
const cashOf = async (id: string) => (await db.select().from(schema.cashReceipts).where(eq(schema.cashReceipts.id, id)))[0];
const journalIds = async (kind: "payment_receipt" | "payment_disbursement" | "cash_receipt") =>
  (await listUnpostedJournalSources(env.DB, kind, {})).map((r) => r.sourceRefId);

beforeEach(async () => {
  await db.delete(schema.paymentReceipts);
  await db.delete(schema.cashReceipts);
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.paymentDisbursements);
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.journalPostingEvents);
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.partnerContacts);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.delete("config");

  for (const id of ["applicant-1", "approver-1"]) {
    await db.insert(schema.users).values({ id, employeeNumber: id, email: `${id}@example.com`, name: id, isActive: true, createdAt: now, updatedAt: now });
  }
  await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
  await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", ...audit });
});


async function markPosted(sourceType: string, eventType: string, sourceRefId: string) {
  await db.insert(schema.journalPostingEvents).values({
    id: crypto.randomUUID(), sourceType, sourceRefId, eventType, payload: "{}", status: "POSTED",
    requestedById: "applicant-1", requestedAt: now,
  });
}
const disbursementsOf = (paymentHeaderId: string) =>
  db.select().from(schema.paymentDisbursements).where(eq(schema.paymentDisbursements.paymentHeaderId, paymentHeaderId));
const message = async (res: Response) => JSON.stringify(await res.json());

describe("入金消込の取消(承認機能が無効)", () => {
  beforeEach(async () => {
    await seedBilling("BL-1");
  });

  it("取り消すと入金を消し、請求の消込額・消込状態を戻す", async () => {
    await post(billingRouter, "/BL-1/payment-receipts", { receivedDate: now.toISOString(), amount: 4000 });
    await post(billingRouter, "/BL-1/payment-receipts", { receivedDate: now.toISOString(), amount: 6000 });
    expect(await billingOf("BL-1")).toMatchObject({ reconciledAmount: 10000, reconciliationStatus: "RECONCILED" });
    const target = (await receiptsOf("BL-1")).find((r) => r.amount === 6000)!;

    const res = await del(billingRouter, `/BL-1/payment-receipts/${target.id}`);
    expect(res.status).toBe(200);
    expect((await receiptsOf("BL-1")).map((r) => r.amount)).toEqual([4000]);
    expect(await billingOf("BL-1")).toMatchObject({ reconciledAmount: 4000, reconciliationStatus: "PARTIALLY_RECONCILED" });
  });

  it("既に仕訳にした入金は取り消せない(400)", async () => {
    await post(billingRouter, "/BL-1/payment-receipts", { receivedDate: now.toISOString(), amount: 4000 });
    const [receipt] = await receiptsOf("BL-1");
    await markPosted("payment_receipt", "RECEIPT", receipt.id);
    const res = await del(billingRouter, `/BL-1/payment-receipts/${receipt.id}`);
    expect(res.status).toBe(400);
    expect(await message(res)).toContain("既に仕訳になっているため取り消せません");
    expect(await receiptsOf("BL-1")).toHaveLength(1);
  });

  it("別の請求の入金や、存在しない入金は 404", async () => {
    await seedBilling("BL-2");
    await post(billingRouter, "/BL-2/payment-receipts", { receivedDate: now.toISOString(), amount: 4000 });
    const [receipt] = await receiptsOf("BL-2");
    expect((await del(billingRouter, `/BL-1/payment-receipts/${receipt.id}`)).status).toBe(404);
    expect((await del(billingRouter, "/BL-1/payment-receipts/NONE")).status).toBe(404);
  });
});

describe("入金消込の取消(承認機能が有効)", () => {
  beforeEach(async () => {
    await enable({ is_cash_receipt_approval_enabled: true });
    await seedFlow("sales_billing", "PAYMENT_RECEIPT");
    await seedBilling("BL-1");
    await post(billingRouter, "/BL-1/payment-receipts", { receivedDate: now.toISOString(), amount: 4000 });
    const [receipt] = await receiptsOf("BL-1");
    await decide("approve", receipt.id);
  });

  it("取消を申請すると取消申請中になり、消込額には数えたまま仕訳の候補から外す。承認すると取り消す", async () => {
    const [receipt] = await receiptsOf("BL-1");
    expect(await journalIds("payment_receipt")).toContain(receipt.id);

    const res = await del(billingRouter, `/BL-1/payment-receipts/${receipt.id}`);
    expect(res.status).toBe(200);
    expect(await message(res)).toContain("取消を申請しました");
    expect((await receiptsOf("BL-1"))[0].approvalStatus).toBe("PENDING_DELETION");
    expect((await billingOf("BL-1")).reconciledAmount).toBe(4000);
    expect(await journalIds("payment_receipt")).not.toContain(receipt.id);

    const request = await decide("approve", receipt.id);
    expect(request.requestType).toBe("DELETE");
    expect(await receiptsOf("BL-1")).toHaveLength(0);
    expect(await billingOf("BL-1")).toMatchObject({ reconciledAmount: 0, reconciliationStatus: "UNRECONCILED" });
  });

  it("差し戻すと承認済みに戻り、消込額は変わらない", async () => {
    const [receipt] = await receiptsOf("BL-1");
    await del(billingRouter, `/BL-1/payment-receipts/${receipt.id}`);
    await decide("remand", receipt.id);
    expect((await receiptsOf("BL-1"))[0].approvalStatus).toBe("APPROVED");
    expect((await billingOf("BL-1")).reconciledAmount).toBe(4000);
  });

  it("取消申請中にもう一度取り消そうとすると 400", async () => {
    const [receipt] = await receiptsOf("BL-1");
    await del(billingRouter, `/BL-1/payment-receipts/${receipt.id}`);
    const res = await del(billingRouter, `/BL-1/payment-receipts/${receipt.id}`);
    expect(res.status).toBe(400);
    expect(await message(res)).toContain("既に取消を申請中です");
  });

  it("申請の後に仕訳にされていたら、承認を止めて入金を残す", async () => {
    const [receipt] = await receiptsOf("BL-1");
    await del(billingRouter, `/BL-1/payment-receipts/${receipt.id}`);
    await markPosted("payment_receipt", "RECEIPT", receipt.id);
    await decide("approve", receipt.id, 400);
    expect(await receiptsOf("BL-1")).toHaveLength(1);
    // 承認は書き込まれず、取消の申請は承認待ちのまま(差し戻して承認済みに戻せる)
    const pending = await db
      .select()
      .from(schema.masterApprovalRequests)
      .where(and(eq(schema.masterApprovalRequests.targetId, receipt.id), eq(schema.masterApprovalRequests.status, "PENDING")));
    expect(pending).toHaveLength(1);
  });

  it("承認申請中の入金は取り消せない(400)", async () => {
    await post(billingRouter, "/BL-1/payment-receipts", { receivedDate: now.toISOString(), amount: 1000 });
    const pending = (await receiptsOf("BL-1")).find((r) => r.approvalStatus === "PENDING")!;
    const res = await del(billingRouter, `/BL-1/payment-receipts/${pending.id}`);
    expect(res.status).toBe(400);
    expect(await message(res)).toContain("承認申請中の入金は取り消せません");
  });
});

describe("単体入金の紐づけの解除", () => {
  beforeEach(async () => {
    await seedBilling("BL-1");
    await db.insert(schema.cashReceipts).values({
      id: "CR-1", partnerId: "P-1", receiptDate: now, amount: 3000, method: "BANK_TRANSFER", status: "UNLINKED", ...audit,
    });
    expect((await post(cashReceiptsRouter, "/CR-1/link", { billingHeaderId: "BL-1" })).status).toBe(200);
  });

  it("請求の画面からは取り消せず、単体入金の画面で解除すると、単体入金を未紐づけに戻して請求を戻す", async () => {
    const [receipt] = await receiptsOf("BL-1");
    const res = await del(billingRouter, `/BL-1/payment-receipts/${receipt.id}`);
    expect(res.status).toBe(400);
    expect(await message(res)).toContain("紐づけを解除してください");

    expect((await post(cashReceiptsRouter, "/CR-1/unlink", {})).status).toBe(200);
    expect(await receiptsOf("BL-1")).toHaveLength(0);
    expect(await cashOf("CR-1")).toMatchObject({ status: "UNLINKED", billingHeaderId: null });
    expect(await billingOf("BL-1")).toMatchObject({ reconciledAmount: 0, reconciliationStatus: "UNRECONCILED" });
  });

  it("紐づけていない単体入金は解除できない(400)", async () => {
    await post(cashReceiptsRouter, "/CR-1/unlink", {});
    expect((await post(cashReceiptsRouter, "/CR-1/unlink", {})).status).toBe(400);
  });
});

describe("支払消込の取消・支払の削除", () => {
  beforeEach(async () => {
    await seedPayment("PM-1");
  });

  it("支払消込を取り消すと消込額を戻す(承認機能が無効)", async () => {
    await post(paymentRouter, "/PM-1/disbursements", { paidDate: now.toISOString(), amount: 10000 });
    expect((await paymentOf("PM-1")).reconciliationStatus).toBe("RECONCILED");
    const [d] = await disbursementsOf("PM-1");
    expect((await del(paymentRouter, `/PM-1/disbursements/${d.id}`)).status).toBe(200);
    expect(await disbursementsOf("PM-1")).toHaveLength(0);
    expect(await paymentOf("PM-1")).toMatchObject({ reconciledAmount: 0, reconciliationStatus: "UNRECONCILED" });
  });

  it("既に仕訳にした支払消込は取り消せない(400)", async () => {
    await post(paymentRouter, "/PM-1/disbursements", { paidDate: now.toISOString(), amount: 1000 });
    const [d] = await disbursementsOf("PM-1");
    await markPosted("payment_disbursement", "DISBURSEMENT", d.id);
    expect((await del(paymentRouter, `/PM-1/disbursements/${d.id}`)).status).toBe(400);
  });

  it("承認機能が有効なら取消を申請し、承認で取り消す", async () => {
    await enable({ is_payment_disbursement_approval_enabled: true });
    await seedFlow("purchase_payment", "PAYMENT_DISBURSEMENT");
    await post(paymentRouter, "/PM-1/disbursements", { paidDate: now.toISOString(), amount: 1000 });
    const [d] = await disbursementsOf("PM-1");
    await decide("approve", d.id);
    expect((await paymentOf("PM-1")).reconciledAmount).toBe(1000);

    expect((await del(paymentRouter, `/PM-1/disbursements/${d.id}`)).status).toBe(200);
    expect((await disbursementsOf("PM-1"))[0].approvalStatus).toBe("PENDING_DELETION");
    expect((await paymentOf("PM-1")).reconciledAmount).toBe(1000);
    await decide("approve", d.id);
    expect(await disbursementsOf("PM-1")).toHaveLength(0);
    expect((await paymentOf("PM-1")).reconciledAmount).toBe(0);
  });

  it("下書きの支払を削除すると、つないでいた仕入を未払に戻す", async () => {
    await db.update(schema.paymentHeaders).set({ status: "DRAFT" }).where(eq(schema.paymentHeaders.id, "PM-1"));
    await db.insert(schema.purchaseRecognitions).values({
      id: "PR-1", partnerId: "P-1", recognitionDate: now, status: "APPROVED", documentType: "PURCHASE",
      totalAmount: 10000, taxAmount: 0, paymentStatus: "PAID", ...audit,
    });
    await db.insert(schema.paymentHeaderItems).values({ id: "PI-1", paymentHeaderId: "PM-1", purchaseRecognitionId: "PR-1", amount: 10000, taxAmount: 0 });

    expect((await del(paymentRouter, "/PM-1")).status).toBe(200);
    expect(await paymentOf("PM-1")).toBeUndefined();
    expect(await db.select().from(schema.paymentHeaderItems)).toHaveLength(0);
    const [rec] = await db.select().from(schema.purchaseRecognitions).where(eq(schema.purchaseRecognitions.id, "PR-1"));
    expect(rec.paymentStatus).toBe("UNPAID");
  });

  it("下書きでない支払・支払消込がある支払は削除できない(400)", async () => {
    const res = await del(paymentRouter, "/PM-1");
    expect(res.status).toBe(400);
    expect(await message(res)).toContain("下書きの支払だけ削除できます");

    await db.update(schema.paymentHeaders).set({ status: "DRAFT" }).where(eq(schema.paymentHeaders.id, "PM-1"));
    await post(paymentRouter, "/PM-1/disbursements", { paidDate: now.toISOString(), amount: 1000 });
    const res2 = await del(paymentRouter, "/PM-1");
    expect(res2.status).toBe(400);
    expect(await message(res2)).toContain("支払消込が記録されているため削除できません");
  });
});
