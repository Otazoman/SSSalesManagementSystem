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
import { purchaseRefundsRouter } from "../../routes/purchase/refunds/index";
import { cashDisbursementsRouter } from "../../routes/purchase/cash-disbursements/index";
import { WorkflowTasksService } from "../../routes/workflow/workflow-tasks/workflow-tasks.service";
import { listUnpostedJournalSources } from "../../platform/journal/journal-sources";
import { grantScreenPermissionsToRole, BUSINESS_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { respondError } from "../../platform/http/error-handler";
import { createRequestScope } from "../../platform/http/request-scope";
import { resolveOperatorEmployeeNumber } from "../../platform/repository/fallback-operator";
import { createDb } from "../../platform/db/create-db";

// REQ-030 手順4b: 支払消込の差額(不足を理由つきで消込に含める)・過払い(仮払金の単体支払にする)・仕入先からの返金(単体支払・合計がマイナスの支払)。
// ヘルパーは reconciliation-adjustment-refund.test.ts(4a)と同じ形(複製)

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
  await db.delete(schema.cashDisbursements);
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.journalPostingEvents);
  await db.delete(schema.refunds);
  await db.delete(schema.journalPostingPatterns);
  await db.delete(schema.taxCategories);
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



async function setUpRules() {
  await db.insert(schema.accounts).values(
    [
      ["1111", "現金預金"],
      ["2101", "買掛金"],
      ["1191", "仮払金"],
      ["7101", "支払手数料"],
      ["5102", "仕入値引"],
      ["1181", "仮払消費税"],
      ["8101", "雑収入"],
    ].map(([code, name]) => ({ code, name, status: "active", ...audit })),
  );
  await db.insert(schema.taxCategories).values({ code: "TAX_10", name: "10%", taxType: "STANDARD", taxRate: 0.1 });
  await db.insert(schema.journalPostingRules).values([
    { eventType: "TEMPORARY_PAYMENT", enabled: true },
    { eventType: "DISBURSEMENT_ADJUSTMENT", enabled: true },
    { eventType: "REFUND_FROM_SUPPLIER", enabled: true },
  ]);
  const p = (eventType: string, documentType: string, lineKind: string, debit: string, credit: string, taxCategoryCode: string | null = null) => ({
    eventType: eventType as never, documentType, lineKind: lineKind as never, debitAccountCode: debit, creditAccountCode: credit, taxCategoryCode,
  });
  await db.insert(schema.journalPostingPatterns).values([
    p("TEMPORARY_PAYMENT", "DEFAULT", "BODY", "1191", "1111"),
    p("DISBURSEMENT_ADJUSTMENT", "FEE", "BODY", "2101", "7101", "TAX_10"),
    p("DISBURSEMENT_ADJUSTMENT", "FEE", "TAX", "2101", "1181"),
    p("DISBURSEMENT_ADJUSTMENT", "DISCOUNT", "BODY", "2101", "5102", "TAX_10"),
    p("DISBURSEMENT_ADJUSTMENT", "DISCOUNT", "TAX", "2101", "1181"),
    p("DISBURSEMENT_ADJUSTMENT", "OTHER", "BODY", "2101", "8101"),
    p("REFUND_FROM_SUPPLIER", "TEMPORARY", "BODY", "1111", "1191"),
    p("REFUND_FROM_SUPPLIER", "PAYABLE", "BODY", "1111", "2101"),
  ]);
}

const eventsOf = (sourceType: string, sourceRefId: string) =>
  db
    .select()
    .from(schema.journalPostingEvents)
    .where(and(eq(schema.journalPostingEvents.sourceType, sourceType), eq(schema.journalPostingEvents.sourceRefId, sourceRefId)));
const message = async (res: Response) => JSON.stringify(await res.json());
const pay = (body: Record<string, unknown>, id = "PM-1") => post(paymentRouter, `/${id}/disbursements`, { paidDate: now.toISOString(), ...body });
const linesOf = async (batchId: string | null) =>
  (await journalDb.select().from(journalSchema.journalLines).where(eq(journalSchema.journalLines.batchId, batchId!))).map(
    (l) => [l.side, l.accountCode, l.amount],
  );
const disbursementsOf = (paymentHeaderId: string) =>
  db.select().from(schema.paymentDisbursements).where(eq(schema.paymentDisbursements.paymentHeaderId, paymentHeaderId));
const refundsOf = () => db.select().from(schema.refunds);

describe("支払消込の差額・過払い(承認機能が無効)", () => {
  beforeEach(async () => {
    await seedPayment("PM-1", 10000);
  });

  it("振込手数料を差し引いて払った支払は、差額を含めて消込済みにし、差額の仕訳(買掛金 / 支払手数料・仮払消費税)を自動で起こす", async () => {
    await setUpRules();
    const res = await pay({ amount: 9340, adjustment: { reason: "FEE", amount: 660 } });
    expect(res.status).toBe(200);
    expect(await message(res)).toContain("差額 ¥660 を消込に含めました");
    expect(await paymentOf("PM-1")).toMatchObject({ reconciledAmount: 10000, reconciliationStatus: "RECONCILED" });
    const [d] = await disbursementsOf("PM-1");
    expect(d).toMatchObject({ amount: 9340, adjustmentAmount: 660, adjustmentReason: "FEE" });
    const [event] = await eventsOf("payment_disbursement_adjustment", d.id);
    expect(event).toMatchObject({ eventType: "DISBURSEMENT_ADJUSTMENT", status: "POSTED" });
    expect((await linesOf(event.postedBatchId)).sort()).toEqual(
      [
        ["DEBIT", "2101", 600],
        ["CREDIT", "7101", 600],
        ["DEBIT", "2101", 60],
        ["CREDIT", "1181", 60],
      ].sort(),
    );
  });

  it("差額が未消込額と支払額の差でない時は 400 で、何も記録しない", async () => {
    const res = await pay({ amount: 9000, adjustment: { reason: "FEE", amount: 500 } });
    expect(res.status).toBe(400);
    expect(await message(res)).toContain("¥1,000 にしてください");
    expect(await disbursementsOf("PM-1")).toHaveLength(0);
  });

  it("差額を含めた支払消込を取り消すと、差額も一緒に戻る", async () => {
    await pay({ amount: 9340, adjustment: { reason: "FEE", amount: 660 } });
    const [d] = await disbursementsOf("PM-1");
    expect((await call(paymentRouter, `/PM-1/disbursements/${d.id}`, { method: "DELETE" })).status).toBe(200);
    expect(await paymentOf("PM-1")).toMatchObject({ reconciledAmount: 0, reconciliationStatus: "UNRECONCILED" });
  });

  it("未消込額を超える支払は、超えた分を仮払金(単体支払)として登録し、その仕訳を起こす", async () => {
    await setUpRules();
    const res = await pay({ amount: 12000 });
    expect(res.status).toBe(200);
    expect(await message(res)).toContain("仮払金");
    expect(await paymentOf("PM-1")).toMatchObject({ reconciledAmount: 10000, reconciliationStatus: "RECONCILED" });
    const [cash] = await db.select().from(schema.cashDisbursements);
    expect(cash).toMatchObject({ partnerId: "P-1", amount: 2000, status: "UNLINKED" });
    expect((await eventsOf("cash_disbursement", cash.id))[0]).toMatchObject({ eventType: "TEMPORARY_PAYMENT", status: "POSTED" });
  });
});

describe("支払消込の差額・過払い(承認機能が有効)", () => {
  beforeEach(async () => {
    await enable({ is_payment_disbursement_approval_enabled: true });
    await seedFlow("purchase_payment", "PAYMENT_DISBURSEMENT");
    await seedPayment("PM-1", 10000);
    await setUpRules();
  });

  it("差額を含めた支払消込は、承認されると消込済みになり差額の仕訳を起こす。過払いは 400", async () => {
    expect((await pay({ amount: 12000 })).status).toBe(400);
    await pay({ amount: 9340, adjustment: { reason: "DISCOUNT", amount: 660 } });
    const [d] = await disbursementsOf("PM-1");
    expect((await paymentOf("PM-1")).reconciledAmount).toBe(0);
    await decide("approve", d.id);
    expect(await paymentOf("PM-1")).toMatchObject({ reconciledAmount: 10000, reconciliationStatus: "RECONCILED" });
    expect((await eventsOf("payment_disbursement_adjustment", d.id))[0]).toMatchObject({ status: "POSTED" });
  });
});

describe("仕入先からの返金(承認機能が無効)", () => {
  it("単体支払の一部の返金を受けると「現金預金 / 仮払金」を起こし、残りだけを支払へ紐づける。返金を受けた単体支払は削除できない", async () => {
    await setUpRules();
    await seedPayment("PM-1", 10000);
    await post(cashDisbursementsRouter, "/register", { partnerId: "P-1", disbursementDate: now.toISOString(), amount: 3000 });
    const [cash] = await db.select().from(schema.cashDisbursements);

    expect(
      (await post(purchaseRefundsRouter, "/register", { sourceType: "CASH_DISBURSEMENT", sourceId: cash.id, refundDate: now.toISOString(), amount: 1000 }))
        .status,
    ).toBe(200);
    const [refund] = await refundsOf();
    expect(refund).toMatchObject({ direction: "FROM_SUPPLIER", partnerId: "P-1", amount: 1000 });
    const [event] = await eventsOf("refund", refund.id);
    expect(event).toMatchObject({ eventType: "REFUND_FROM_SUPPLIER", status: "POSTED" });
    expect((await linesOf(event.postedBatchId)).sort()).toEqual(
      [
        ["DEBIT", "1111", 1000],
        ["CREDIT", "1191", 1000],
      ].sort(),
    );
    expect(
      (await post(purchaseRefundsRouter, "/register", { sourceType: "CASH_DISBURSEMENT", sourceId: cash.id, refundDate: now.toISOString(), amount: 2001 }))
        .status,
    ).toBe(400);
    expect((await call(cashDisbursementsRouter, `/${cash.id}`, { method: "DELETE" })).status).toBe(400);
    expect((await post(cashDisbursementsRouter, `/${cash.id}/link`, { paymentHeaderId: "PM-1" })).status).toBe(200);
    expect((await disbursementsOf("PM-1"))[0].amount).toBe(2000);
    const list = (await (await call(cashDisbursementsRouter, "/")).json()) as any[];
    expect(list[0].refundedAmount).toBe(1000);
  });

  it("合計がマイナスの支払は、0円の支払では完了にできず、返金で残りが0円になると消込済みになる", async () => {
    await seedPayment("PM-NEG", -1000);
    const zero = await pay({ amount: 0 }, "PM-NEG");
    expect(zero.status).toBe(400);
    expect(await message(zero)).toContain("仕入先からの返金を登録してください");
    expect(
      (await post(purchaseRefundsRouter, "/register", { sourceType: "PAYMENT", sourceId: "PM-NEG", refundDate: now.toISOString(), amount: 1001 })).status,
    ).toBe(400);
    await post(purchaseRefundsRouter, "/register", { sourceType: "PAYMENT", sourceId: "PM-NEG", refundDate: now.toISOString(), amount: 1000 });
    expect(await paymentOf("PM-NEG")).toMatchObject({ reconciledAmount: -1000, reconciliationStatus: "RECONCILED" });
    const detail = (await (await call(paymentRouter, "/PM-NEG")).json()) as any;
    expect(detail.refunds).toHaveLength(1);
  });

  it("合計がプラスの支払には返金を登録できない", async () => {
    await seedPayment("PM-1", 10000);
    const res = await post(purchaseRefundsRouter, "/register", { sourceType: "PAYMENT", sourceId: "PM-1", refundDate: now.toISOString(), amount: 100 });
    expect(res.status).toBe(400);
    expect(await message(res)).toContain("合計がマイナスの支払だけ");
  });
});

describe("仕入先からの返金(承認機能が有効)", () => {
  it("申請中は支払の消込額に入れず、承認されると反映して仕訳を起こす", async () => {
    await enable({ is_payment_disbursement_approval_enabled: true });
    await seedFlow("purchase_payment", "REFUND");
    await setUpRules();
    await seedPayment("PM-NEG", -1000);
    await post(purchaseRefundsRouter, "/register", { sourceType: "PAYMENT", sourceId: "PM-NEG", refundDate: now.toISOString(), amount: 1000 });
    const [refund] = await refundsOf();
    expect(refund.approvalStatus).toBe("PENDING");
    expect((await paymentOf("PM-NEG")).reconciledAmount).toBe(0);
    await decide("approve", refund.id);
    expect(await paymentOf("PM-NEG")).toMatchObject({ reconciledAmount: -1000, reconciliationStatus: "RECONCILED" });
    expect((await eventsOf("refund", refund.id))[0]).toMatchObject({ eventType: "REFUND_FROM_SUPPLIER", status: "POSTED" });
  });
});
