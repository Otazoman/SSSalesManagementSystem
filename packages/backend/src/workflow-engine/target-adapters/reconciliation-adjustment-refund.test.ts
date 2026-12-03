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
import { refundsRouter } from "../../routes/sales/refunds/index";
import { journalPostingRulesRouter } from "../../routes/master/journal-posting-rules/index";
import { WorkflowTasksService } from "../../routes/workflow/workflow-tasks/workflow-tasks.service";
import { listUnpostedJournalSources } from "../../platform/journal/journal-sources";
import { grantScreenPermissionsToRole, BUSINESS_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { respondError } from "../../platform/http/error-handler";
import { createRequestScope } from "../../platform/http/request-scope";
import { resolveOperatorEmployeeNumber } from "../../platform/repository/fallback-operator";
import { createDb } from "../../platform/db/create-db";

// REQ-030 手順4a: 入金消込の差額(不足を理由つきで消込に含める)・得意先への返金(単体入金・合計がマイナスの請求)。
// ヘルパーは cash-receipt-temporary-journal.test.ts と同じ形(複製)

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
      ["1131", "売掛金"],
      ["2191", "仮受金"],
      ["7101", "支払手数料"],
      ["4102", "売上値引"],
      ["1181", "仮払消費税"],
      ["2301", "仮受消費税"],
      ["7999", "雑損失"],
    ].map(([code, name]) => ({ code, name, status: "active", ...audit })),
  );
  await db.insert(schema.taxCategories).values({ code: "TAX_10", name: "10%", taxType: "STANDARD", taxRate: 0.1 });
  await db.insert(schema.journalPostingRules).values([
    { eventType: "TEMPORARY_RECEIPT", enabled: true },
    { eventType: "RECEIPT_ADJUSTMENT", enabled: true },
    { eventType: "REFUND_TO_CUSTOMER", enabled: true },
  ]);
  const p = (eventType: string, documentType: string, lineKind: string, debit: string, credit: string, taxCategoryCode: string | null = null) => ({
    eventType: eventType as never, documentType, lineKind: lineKind as never, debitAccountCode: debit, creditAccountCode: credit, taxCategoryCode,
  });
  await db.insert(schema.journalPostingPatterns).values([
    p("TEMPORARY_RECEIPT", "DEFAULT", "BODY", "1111", "2191"),
    p("RECEIPT_ADJUSTMENT", "FEE", "BODY", "7101", "1131", "TAX_10"),
    p("RECEIPT_ADJUSTMENT", "FEE", "TAX", "1181", "1131"),
    p("RECEIPT_ADJUSTMENT", "DISCOUNT", "BODY", "4102", "1131", "TAX_10"),
    p("RECEIPT_ADJUSTMENT", "DISCOUNT", "TAX", "2301", "1131"),
    p("RECEIPT_ADJUSTMENT", "OTHER", "BODY", "7999", "1131"),
    p("REFUND_TO_CUSTOMER", "TEMPORARY", "BODY", "2191", "1111"),
    p("REFUND_TO_CUSTOMER", "RECEIVABLE", "BODY", "1131", "1111"),
  ]);
}

const eventsOf = (sourceType: string, sourceRefId: string) =>
  db
    .select()
    .from(schema.journalPostingEvents)
    .where(and(eq(schema.journalPostingEvents.sourceType, sourceType), eq(schema.journalPostingEvents.sourceRefId, sourceRefId)));
const message = async (res: Response) => JSON.stringify(await res.json());
const record = (body: Record<string, unknown>) => post(billingRouter, "/BL-1/payment-receipts", { receivedDate: now.toISOString(), ...body });
const linesOf = async (batchId: string | null) =>
  (await journalDb.select().from(journalSchema.journalLines).where(eq(journalSchema.journalLines.batchId, batchId!))).map(
    (l) => [l.side, l.accountCode, l.amount],
  );
const refundsOf = () => db.select().from(schema.refunds);

describe("入金消込の差額(承認機能が無効)", () => {
  beforeEach(async () => {
    await seedBilling("BL-1", 10000);
  });

  it("振込手数料を引かれた入金は、差額を含めて消込済みにし、差額の仕訳(税抜・消費税)を自動で起こす", async () => {
    await setUpRules();
    const res = await record({ amount: 9340, adjustment: { reason: "FEE", amount: 660 } });
    expect(res.status).toBe(200);
    expect(await message(res)).toContain("差額 ¥660 を消込に含めました");
    expect(await billingOf("BL-1")).toMatchObject({ reconciledAmount: 10000, reconciliationStatus: "RECONCILED" });
    const [receipt] = await receiptsOf("BL-1");
    expect(receipt).toMatchObject({ amount: 9340, adjustmentAmount: 660, adjustmentReason: "FEE" });
    const [event] = await eventsOf("payment_receipt_adjustment", receipt.id);
    expect(event).toMatchObject({ eventType: "RECEIPT_ADJUSTMENT", status: "POSTED" });
    expect((await linesOf(event.postedBatchId)).sort()).toEqual(
      [
        ["DEBIT", "7101", 600],
        ["CREDIT", "1131", 600],
        ["DEBIT", "1181", 60],
        ["CREDIT", "1131", 60],
      ].sort(),
    );
  });

  it("税の区分が無い理由(その他)は、消費税を分けずに1組で仕訳にする", async () => {
    await setUpRules();
    await record({ amount: 9990, adjustment: { reason: "OTHER", amount: 10 } });
    const [receipt] = await receiptsOf("BL-1");
    const [event] = await eventsOf("payment_receipt_adjustment", receipt.id);
    expect((await linesOf(event.postedBatchId)).sort()).toEqual(
      [
        ["DEBIT", "7999", 10],
        ["CREDIT", "1131", 10],
      ].sort(),
    );
  });

  it("差額が未消込額と入金額の差でない・入金額が未消込額以上の時は 400 で、何も記録しない", async () => {
    const wrong = await record({ amount: 9000, adjustment: { reason: "FEE", amount: 500 } });
    expect(wrong.status).toBe(400);
    expect(await message(wrong)).toContain("¥1,000 にしてください");
    expect((await record({ amount: 10000, adjustment: { reason: "FEE", amount: 1 } })).status).toBe(400);
    expect(await receiptsOf("BL-1")).toHaveLength(0);
  });

  it("差額を含めた入金を取り消すと、差額も一緒に戻る。差額の仕訳を作った後は取り消せない", async () => {
    await record({ amount: 9340, adjustment: { reason: "FEE", amount: 660 } });
    const [receipt] = await receiptsOf("BL-1");
    expect((await call(billingRouter, `/BL-1/payment-receipts/${receipt.id}`, { method: "DELETE" })).status).toBe(200);
    expect(await billingOf("BL-1")).toMatchObject({ reconciledAmount: 0, reconciliationStatus: "UNRECONCILED" });

    await setUpRules();
    await record({ amount: 9340, adjustment: { reason: "FEE", amount: 660 } });
    const [again] = await receiptsOf("BL-1");
    const res = await call(billingRouter, `/BL-1/payment-receipts/${again.id}`, { method: "DELETE" });
    expect(res.status).toBe(400);
    expect(await message(res)).toContain("差額は既に仕訳になっている");
  });
});

describe("入金消込の差額(承認機能が有効)", () => {
  beforeEach(async () => {
    await enable({ is_cash_receipt_approval_enabled: true });
    await seedFlow("sales_billing", "PAYMENT_RECEIPT");
    await seedBilling("BL-1", 10000);
    await setUpRules();
  });

  it("申請中は消込額に入らず、承認されると差額を含めて消込済みにし、差額の仕訳を起こす", async () => {
    await record({ amount: 9340, adjustment: { reason: "DISCOUNT", amount: 660 } });
    const [receipt] = await receiptsOf("BL-1");
    expect(receipt.approvalStatus).toBe("PENDING");
    expect((await billingOf("BL-1")).reconciledAmount).toBe(0);
    await decide("approve", receipt.id);
    expect(await billingOf("BL-1")).toMatchObject({ reconciledAmount: 10000, reconciliationStatus: "RECONCILED" });
    expect((await eventsOf("payment_receipt_adjustment", receipt.id))[0]).toMatchObject({ status: "POSTED" });
  });
});

describe("得意先への返金(承認機能が無効)", () => {
  it("単体入金の一部を返金すると「仮受金 / 現金預金」を起こし、残りだけを請求へ紐づける。返金した入金は削除できない", async () => {
    await setUpRules();
    await seedBilling("BL-1", 10000);
    await post(cashReceiptsRouter, "/register", { partnerId: "P-1", receiptDate: now.toISOString(), amount: 3000 });
    const [cash] = await db.select().from(schema.cashReceipts);

    const res = await post(refundsRouter, "/register", { sourceType: "CASH_RECEIPT", sourceId: cash.id, refundDate: now.toISOString(), amount: 1000 });
    expect(res.status).toBe(200);
    const [refund] = await refundsOf();
    expect(refund).toMatchObject({ direction: "TO_CUSTOMER", partnerId: "P-1", amount: 1000, approvalStatus: "APPROVED" });
    const [event] = await eventsOf("refund", refund.id);
    expect(event).toMatchObject({ eventType: "REFUND_TO_CUSTOMER", status: "POSTED" });
    expect((await linesOf(event.postedBatchId)).sort()).toEqual(
      [
        ["DEBIT", "2191", 1000],
        ["CREDIT", "1111", 1000],
      ].sort(),
    );

    // 返せる残り(2,000円)を超える返金は 400
    expect(
      (await post(refundsRouter, "/register", { sourceType: "CASH_RECEIPT", sourceId: cash.id, refundDate: now.toISOString(), amount: 2001 })).status,
    ).toBe(400);
    // 削除できない
    expect((await call(cashReceiptsRouter, `/${cash.id}`, { method: "DELETE" })).status).toBe(400);
    // 紐づけると、残りの 2,000円だけが入金になる
    expect((await post(cashReceiptsRouter, `/${cash.id}/link`, { billingHeaderId: "BL-1" })).status).toBe(200);
    expect((await receiptsOf("BL-1"))[0].amount).toBe(2000);
    // 一覧に返金した額が出る
    const list = (await (await call(cashReceiptsRouter, "/")).json()) as any[];
    expect(list[0].refundedAmount).toBe(1000);
  });

  it("合計がマイナスの請求は、0円の入金では完了にできず、返金で残りが0円になると消込済みになる。返金を削除すると戻る", async () => {
    await seedBilling("BL-NEG", -1000);
    const zero = await post(billingRouter, "/BL-NEG/payment-receipts", { receivedDate: now.toISOString(), amount: 0 });
    expect(zero.status).toBe(400);
    expect(await message(zero)).toContain("返金を登録してください");

    expect(
      (await post(refundsRouter, "/register", { sourceType: "BILLING", sourceId: "BL-NEG", refundDate: now.toISOString(), amount: 1001 })).status,
    ).toBe(400);
    expect(
      (await post(refundsRouter, "/register", { sourceType: "BILLING", sourceId: "BL-NEG", refundDate: now.toISOString(), amount: 400 })).status,
    ).toBe(200);
    expect(await billingOf("BL-NEG")).toMatchObject({ reconciledAmount: -400, reconciliationStatus: "PARTIALLY_RECONCILED" });
    await post(refundsRouter, "/register", { sourceType: "BILLING", sourceId: "BL-NEG", refundDate: now.toISOString(), amount: 600 });
    expect(await billingOf("BL-NEG")).toMatchObject({ reconciledAmount: -1000, reconciliationStatus: "RECONCILED" });

    const [first] = await refundsOf();
    expect((await call(refundsRouter, `/${first.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await billingOf("BL-NEG")).reconciliationStatus).toBe("PARTIALLY_RECONCILED");
    // 請求の詳細に返金が出る
    const detail = (await (await call(billingRouter, "/BL-NEG")).json()) as any;
    expect(detail.refunds).toHaveLength(1);
  });

  it("合計がプラスの請求には返金できない", async () => {
    await seedBilling("BL-1", 10000);
    const res = await post(refundsRouter, "/register", { sourceType: "BILLING", sourceId: "BL-1", refundDate: now.toISOString(), amount: 100 });
    expect(res.status).toBe(400);
    expect(await message(res)).toContain("合計がマイナスの請求だけ");
  });
});

describe("得意先への返金(承認機能が有効)", () => {
  it("申請中は請求の消込額に入れず、承認されると反映して仕訳を起こす", async () => {
    await enable({ is_cash_receipt_approval_enabled: true });
    await seedFlow("sales_billing", "REFUND");
    await setUpRules();
    await seedBilling("BL-NEG", -1000);
    await post(refundsRouter, "/register", { sourceType: "BILLING", sourceId: "BL-NEG", refundDate: now.toISOString(), amount: 1000 });
    const [refund] = await refundsOf();
    expect(refund.approvalStatus).toBe("PENDING");
    expect((await billingOf("BL-NEG")).reconciledAmount).toBe(0);
    // 申請中の分は、返せる残りから引く
    expect(
      (await post(refundsRouter, "/register", { sourceType: "BILLING", sourceId: "BL-NEG", refundDate: now.toISOString(), amount: 1 })).status,
    ).toBe(400);
    await decide("approve", refund.id);
    expect(await billingOf("BL-NEG")).toMatchObject({ reconciledAmount: -1000, reconciliationStatus: "RECONCILED" });
    expect((await eventsOf("refund", refund.id))[0]).toMatchObject({ eventType: "REFUND_TO_CUSTOMER", status: "POSTED" });
  });
});

describe("仕訳ルール: 入金の差額の税の区分", () => {
  it("組ごとに税の区分を保存し、一覧で返す", async () => {
    await setUpRules();
    const ctx = createExecutionContext();
    const res = await journalPostingRulesRouter.request(
      "/RECEIPT_ADJUSTMENT",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: await cookieOf("applicant-1") },
        body: JSON.stringify({
          enabled: true,
          patterns: [
            { documentType: "FEE", lineKind: "BODY", debitAccountCode: "7101", creditAccountCode: "1131", taxCategoryCode: "TAX_10" },
            { documentType: "DISCOUNT", lineKind: "BODY", debitAccountCode: "4102", creditAccountCode: "1131", taxCategoryCode: null },
            { documentType: "OTHER", lineKind: "BODY", debitAccountCode: "7999", creditAccountCode: "1131" },
          ],
        }),
      },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const saved = await db.select().from(schema.journalPostingPatterns).where(eq(schema.journalPostingPatterns.eventType, "RECEIPT_ADJUSTMENT"));
    expect(saved.find((p) => p.documentType === "FEE" && p.lineKind === "BODY")?.taxCategoryCode).toBe("TAX_10");
    expect(saved.find((p) => p.documentType === "DISCOUNT" && p.lineKind === "BODY")?.taxCategoryCode).toBeNull();
  });
});
