import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import * as journalSchema from "../../db/journal-schema";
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

// REQ-030 手順3: 単体入金は仮受金で計上し、登録した時(承認機能が有効なら承認された時)に「現金預金 / 仮受金」を自動で起こす。
// 請求へ紐づけた時(承認機能が有効なら承認された時)は「仮受金 / 売掛金」(仮受の振替)を自動で起こし、その後は紐づけを解除できない。
// 仕訳ルールが無い時は仕訳を作らず(「伝票を選んで仕訳を作る」画面に残る)、元の操作は取り消さない。ヘルパーは reconciliation-cancel.test.ts と同じ形(複製)

const db = drizzle(env.DB, { schema });
const journalDb = drizzle(env.DB_JOURNAL, { schema: journalSchema });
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
  await db.delete(schema.journalPostingPatterns);
  await db.delete(schema.journalPostingRules);
  await db.delete(schema.accounts);
  await journalDb.delete(journalSchema.journalLines);
  await journalDb.delete(journalSchema.journalBatches);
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



async function setUpTemporaryReceiptRules() {
  await db.insert(schema.accounts).values(
    [
      ["1111", "現金預金"],
      ["1131", "売掛金"],
      ["2191", "仮受金"],
    ].map(([code, name]) => ({ code, name, status: "active", ...audit })),
  );
  await db.insert(schema.journalPostingRules).values([
    { eventType: "TEMPORARY_RECEIPT", enabled: true },
    { eventType: "TEMPORARY_RECEIPT_CLEARING", enabled: true },
  ]);
  await db.insert(schema.journalPostingPatterns).values([
    { eventType: "TEMPORARY_RECEIPT", documentType: "DEFAULT", lineKind: "BODY", debitAccountCode: "1111", creditAccountCode: "2191" },
    { eventType: "TEMPORARY_RECEIPT_CLEARING", documentType: "DEFAULT", lineKind: "BODY", debitAccountCode: "2191", creditAccountCode: "1131" },
  ]);
}

const eventsOf = (sourceType: string, sourceRefId: string) =>
  db
    .select()
    .from(schema.journalPostingEvents)
    .where(and(eq(schema.journalPostingEvents.sourceType, sourceType), eq(schema.journalPostingEvents.sourceRefId, sourceRefId)));
const message = async (res: Response) => JSON.stringify(await res.json());
const register = (amount = 3000) =>
  post(cashReceiptsRouter, "/register", { partnerId: "P-1", receiptDate: now.toISOString(), amount, method: "BANK_TRANSFER" });
const onlyCashReceiptId = async () => (await db.select().from(schema.cashReceipts))[0].id;

describe("単体入金の仮受金の仕訳(承認機能が無効)", () => {
  beforeEach(async () => {
    await seedBilling("BL-1");
  });

  it("登録すると「現金預金 / 仮受金」を自動で起こす。仕訳にした入金は削除できない", async () => {
    await setUpTemporaryReceiptRules();
    const res = await register();
    expect(res.status).toBe(200);
    expect(await message(res)).toContain("仕訳を作りました");
    const id = await onlyCashReceiptId();
    const [event] = await eventsOf("cash_receipt", id);
    expect(event).toMatchObject({ eventType: "TEMPORARY_RECEIPT", status: "POSTED" });
    const lines = await journalDb.select().from(journalSchema.journalLines);
    expect(lines.map((l) => [l.side, l.accountCode]).sort()).toEqual([
      ["CREDIT", "2191"],
      ["DEBIT", "1111"],
    ]);

    const del = await call(cashReceiptsRouter, `/${id}`, { method: "DELETE" });
    expect(del.status).toBe(400);
    expect(await message(del)).toContain("既に仕訳になっているため削除できません");
  });

  it("仕訳ルールが無い時は、入金は登録して仕訳は作らず、仕訳を作る画面の候補に残る", async () => {
    const res = await register();
    expect(res.status).toBe(200);
    expect(await message(res)).toContain("仕訳は作れませんでした");
    const id = await onlyCashReceiptId();
    expect(await eventsOf("cash_receipt", id)).toHaveLength(0);
    expect(await journalIds("cash_receipt")).toContain(id);
  });

  it("請求へ紐づけると「仮受金 / 売掛金」を自動で起こし、その後は紐づけを解除できない", async () => {
    await setUpTemporaryReceiptRules();
    await register();
    const id = await onlyCashReceiptId();
    const linkRes = await post(cashReceiptsRouter, `/${id}/link`, { billingHeaderId: "BL-1" });
    expect(linkRes.status).toBe(200);
    expect(await message(linkRes)).toContain("仕訳を作りました");
    const [receipt] = await receiptsOf("BL-1");
    const [event] = await eventsOf("cash_receipt_link", receipt.id);
    expect(event).toMatchObject({ eventType: "TEMPORARY_RECEIPT_CLEARING", status: "POSTED" });

    const unlink = await post(cashReceiptsRouter, `/${id}/unlink`, {});
    expect(unlink.status).toBe(400);
    expect(await message(unlink)).toContain("仮受金の振替");
    expect(await cashOf(id)).toMatchObject({ status: "LINKED" });
  });

  it("紐づけの仕訳を作れなかった時は、紐づけを解除できる", async () => {
    await register();
    const id = await onlyCashReceiptId();
    await post(cashReceiptsRouter, `/${id}/link`, { billingHeaderId: "BL-1" });
    expect((await post(cashReceiptsRouter, `/${id}/unlink`, {})).status).toBe(200);
    expect(await cashOf(id)).toMatchObject({ status: "UNLINKED" });
  });

  it("請求額を超えた入金で作った単体入金も、仮受金の仕訳を自動で起こす", async () => {
    await setUpTemporaryReceiptRules();
    const res = await post(billingRouter, "/BL-1/payment-receipts", { receivedDate: now.toISOString(), amount: 12000 });
    expect(await message(res)).toContain("仮受金");
    const id = await onlyCashReceiptId();
    const [event] = await eventsOf("cash_receipt", id);
    expect(event).toMatchObject({ eventType: "TEMPORARY_RECEIPT", status: "POSTED" });
  });
});

describe("単体入金の仮受金の仕訳(承認機能が有効)", () => {
  beforeEach(async () => {
    await enable({ is_cash_receipt_approval_enabled: true });
    await seedFlow("sales_billing", "CASH_RECEIPT");
    await seedFlow("sales_billing", "PAYMENT_RECEIPT");
    await seedBilling("BL-1");
    await setUpTemporaryReceiptRules();
  });

  it("登録しただけでは仕訳を作らず、承認されると仮受金の仕訳を作る。紐づけも承認されると振替の仕訳を作る", async () => {
    await register();
    const id = await onlyCashReceiptId();
    expect(await eventsOf("cash_receipt", id)).toHaveLength(0);
    await decide("approve", id);
    expect((await eventsOf("cash_receipt", id))[0]).toMatchObject({ eventType: "TEMPORARY_RECEIPT", status: "POSTED" });

    await post(cashReceiptsRouter, `/${id}/link`, { billingHeaderId: "BL-1" });
    const [receipt] = await receiptsOf("BL-1");
    expect(await eventsOf("cash_receipt_link", receipt.id)).toHaveLength(0);
    await decide("approve", receipt.id);
    expect((await eventsOf("cash_receipt_link", receipt.id))[0]).toMatchObject({
      eventType: "TEMPORARY_RECEIPT_CLEARING",
      status: "POSTED",
    });
  });
});
