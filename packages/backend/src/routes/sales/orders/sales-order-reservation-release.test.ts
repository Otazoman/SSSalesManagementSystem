import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq, and } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import type { Env } from "../../../types/env";
import { salesOrdersRouter } from "./index";
import { WorkflowTasksService } from "../../workflow/workflow-tasks/workflow-tasks.service";
import { WorkflowTasksBulkService } from "../../workflow/workflow-tasks/workflow-tasks-bulk.service";
import { grantScreenPermissionsToRole, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { createRequestScope } from "../../../platform/http/request-scope";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { createDb } from "../../../platform/db/create-db";

// BUG-168: 受注の引当を差戻し・取下げ・申請失敗で解放した後、受注がDRAFTに戻った時点で
// 引当カウンタ・引当の記録(ledger)・バックオーダーが残らないことを確かめる。
// 他の受注(ORD-B)の引当が、後の操作で減らないことも確かめる。
// ヘルパー関数は、既存の慣習(sales-order-stock-reservation.service.test.ts)にならい複製している。

const db = drizzle(env.DB, { schema });

// 差戻し・取下げは WorkflowTasksService、一括差戻しは WorkflowTasksBulkService を直接呼ぶ(既存のテストと同じ)
vi.mock("../../../workflow-engine/notifier", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../workflow-engine/notifier")>()),
  sendWorkflowMail: vi.fn(async () => {}),
}));

function buildWorkflowTestApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.post("/remand", async (c) => {
    const body = await c.req.json();
    const result = await WorkflowTasksService.remandTask(createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))), db, body);
    return c.json(result);
  });
  app.post("/cancel", async (c) => {
    const body = await c.req.json();
    const result = await WorkflowTasksService.cancelTask(createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))), db, body);
    return c.json(result);
  });
  app.post("/bulk-remand", async (c) => {
    const body = await c.req.json();
    const result = await new WorkflowTasksBulkService(createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB)))).bulkRemand(db, body);
    return c.json(result);
  });
  return app;
}

async function buildSessionCookieHeader(userId: string, employeeNumber = userId): Promise<string> {
  // 書き込みの API は画面の権限を確かめるため、cookie のロールに販売の画面の権限を付ける
  await grantScreenPermissionsToRole("user", SALES_SCREEN_RESOURCES);
  const token = await signSessionToken(
    {
      userId,
      employeeNumber,
      name: "テストユーザー",
      role: "user",
      deptName: "テスト部署",
      companyName: "テスト会社",
      isAuditEnabled: true,
    },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

async function callSubmitForApproval(id: string, actorUserId: string) {
  const ctx = createExecutionContext();
  const res = await salesOrdersRouter.request(
    `/${id}/submit-for-approval`,
    { method: "POST", headers: { Cookie: await buildSessionCookieHeader(actorUserId) } },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function callUpdateOrder(id: string, actorUserId: string, payload: unknown) {
  const formData = new FormData();
  formData.append("orderData", JSON.stringify(payload));
  const ctx = createExecutionContext();
  const res = await salesOrdersRouter.request(
    `/${id}`,
    { method: "PUT", headers: { Cookie: await buildSessionCookieHeader(actorUserId) }, body: formData },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function callRemandTask(params: { logId: string; requestId: string; userId: string }) {
  const app = buildWorkflowTestApp();
  const ctx = createExecutionContext();
  const res = await app.request(
    "/remand",
    {
      method: "POST",
      headers: { Cookie: await buildSessionCookieHeader(params.userId), "Content-Type": "application/json" },
      body: JSON.stringify(params),
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function callCancelTask(params: { targetId: string; logId: string; userId: string }) {
  const app = buildWorkflowTestApp();
  const ctx = createExecutionContext();
  const res = await app.request(
    "/cancel",
    {
      method: "POST",
      headers: { Cookie: await buildSessionCookieHeader(params.userId), "Content-Type": "application/json" },
      body: JSON.stringify(params),
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function callBulkRemand(params: { logIds: string[]; userId: string; comment?: string | null }) {
  const app = buildWorkflowTestApp();
  const ctx = createExecutionContext();
  const res = await app.request(
    "/bulk-remand",
    {
      method: "POST",
      headers: { Cookie: await buildSessionCookieHeader(params.userId), "Content-Type": "application/json" },
      body: JSON.stringify(params),
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

const now = new Date();

async function seedUser(id: string) {
  await db.insert(schema.users).values({
    id,
    employeeNumber: id,
    email: `${id}@example.com`,
    name: id,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
}

async function seedRole(id: string) {
  await db.insert(schema.roles).values({ id, name: id, createdAt: now });
}

async function seedUserRole(userId: string, roleId: string) {
  await db.insert(schema.userRoles).values({ userId, roleId, departmentSurrogateId: null });
}

async function seedPartner(id: string) {
  await db.insert(schema.partners).values({
    id,
    name: `取引先${id}`,
    creditLimit: 0,
    createdBy: id,
    createdAt: now,
    updatedBy: id,
    updatedAt: now,
  });
}

async function seedApprovalFlow(id: string, requestType: string, steps: Array<{ order: number; roleId: string }>) {
  await db.insert(schema.approvalFlows).values({
    id,
    name: id,
    requestType,
    minAmount: 0,
    maxAmount: 999999999,
    isActive: true,
  });
  for (const step of steps) {
    await db.insert(schema.approvalFlowSteps).values({
      id: `${id}-step-${step.order}`,
      flowId: id,
      stepOrder: step.order,
      approverRoleId: step.roleId,
    });
  }
}

async function seedOrder(id: string, status: "DRAFT" | "APPROVED" = "DRAFT") {
  await db.insert(schema.salesOrders).values({
    id,
    title: `受注${id}`,
    partnerId: "partner-1",
    orderDate: now,
    status,
    totalAmount: 10000,
    taxAmount: 1000,
    createdBy: "applicant-1",
    createdAt: now,
    updatedBy: "applicant-1",
    updatedAt: now,
  });
}

async function seedOrderItem(salesOrderId: string, quantity: number) {
  await db.insert(schema.salesOrderItems).values({
    id: crypto.randomUUID(),
    salesOrderId,
    itemId: "ITEM-X",
    itemName: "テスト品目X",
    quantity,
    unitPrice: 1000,
    amount: 1000 * quantity,
    sortOrder: 0,
    inputType: "MASTER",
  });
}

// 品目X: 本社倉庫(WH1)に在庫 stockQuantity
async function seedItemMasterAndStock(itemId: string, stockQuantity: number) {
  await db.insert(schema.units).values({
    code: "PCS",
    name: "個",
    createdBy: "applicant-1",
    createdAt: now,
    updatedBy: "applicant-1",
    updatedAt: now,
  }).onConflictDoNothing();
  await db.insert(schema.accounts).values({
    code: "ACC1",
    name: "品目",
    createdBy: "applicant-1",
    createdAt: now,
    updatedBy: "applicant-1",
    updatedAt: now,
  }).onConflictDoNothing();
  await db.insert(schema.warehouses).values({
    id: "WH1",
    name: "本社倉庫",
    createdBy: "applicant-1",
    createdAt: now,
    updatedBy: "applicant-1",
    updatedAt: now,
  }).onConflictDoNothing();
  await db.insert(schema.locations).values({
    id: "LOC1",
    warehouseId: "WH1",
    name: "A-1",
    createdBy: "applicant-1",
    createdAt: now,
    updatedBy: "applicant-1",
    updatedAt: now,
  }).onConflictDoNothing();
  await db.insert(schema.items).values({
    id: itemId,
    name: `テスト品目${itemId}`,
    baseUnitCode: "PCS",
    accountCode: "ACC1",
    createdBy: "applicant-1",
    createdAt: now,
    updatedBy: "applicant-1",
    updatedAt: now,
  }).onConflictDoNothing();
  await db.insert(schema.stocks).values({
    id: `STOCK-${itemId}`,
    itemId,
    warehouseId: "WH1",
    locationId: "LOC1",
    lotNumber: "NONE",
    accountCode: "ACC1",
    qualityStatus: "NORMAL",
    quantity: stockQuantity,
    updatedAt: now,
  });
}

async function enableSalesOrderApprovalWorkflow(enabled: boolean) {
  await env.COMPANY_SETTINGS.put(
    "config",
    JSON.stringify({ is_sales_order_approval_enabled: enabled }),
  );
}

// 品目の引当カウンタ(全倉庫の合計)
async function findReservedQuantity(itemId: string): Promise<number> {
  const rows = await db
    .select()
    .from(schema.warehouseStockReservations)
    .where(eq(schema.warehouseStockReservations.itemId, itemId));
  return rows.reduce((sum, r) => sum + r.reservedQuantity, 0);
}

async function findOrder(id: string) {
  const rows = await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, id));
  return rows[0] ?? null;
}

// 受注の明細の引当の記録(ledger)。明細が入れ替わっても受注IDで辿れるよう、明細IDは毎回読み直す
async function findLedgerRowsOfOrder(salesOrderId: string) {
  const items = await db
    .select()
    .from(schema.salesOrderItems)
    .where(eq(schema.salesOrderItems.salesOrderId, salesOrderId));
  const itemIds = new Set(items.map((i) => i.id));
  const ledger = await db.select().from(schema.salesOrderItemReservations);
  return ledger.filter((r) => itemIds.has(r.salesOrderItemId));
}

async function findOrderItemBackorder(salesOrderId: string): Promise<number> {
  const rows = await db
    .select()
    .from(schema.salesOrderItems)
    .where(eq(schema.salesOrderItems.salesOrderId, salesOrderId));
  return rows.reduce((sum, r) => sum + (r.backorderedQuantity ?? 0), 0);
}

async function findPendingRequestAndLog(orderId: string) {
  const reqs = await db
    .select()
    .from(schema.masterApprovalRequests)
    .where(and(eq(schema.masterApprovalRequests.targetId, orderId), eq(schema.masterApprovalRequests.status, "PENDING")));
  const logs = await db
    .select()
    .from(schema.workflowLogs)
    .where(and(eq(schema.workflowLogs.targetId, orderId), eq(schema.workflowLogs.status, "PENDING")));
  return { requestId: reqs[0]?.id ?? null, logId: logs[0]?.id ?? null };
}

// 承認ONで、受注Bを 3 個分 引き当てた状態を作る(品目Xの在庫は10)。承認の申請フローは定義しない(呼び出し側で定義する)
async function setupBWithReservation() {
  await seedItemMasterAndStock("ITEM-X", 10);
  await seedOrder("ORD-B", "DRAFT");
  await seedOrderItem("ORD-B", 3);
  await enableSalesOrderApprovalWorkflow(false);
  const bRes = await callSubmitForApproval("ORD-B", "applicant-1");
  expect(bRes.status).toBe(200);
  expect(await findReservedQuantity("ITEM-X")).toBe(3);
}

// 受注Aを作る(数量 quantity)。承認ONにする
async function setupOrderA(quantity: number) {
  await seedOrder("ORD-A", "DRAFT");
  await seedOrderItem("ORD-A", quantity);
  await enableSalesOrderApprovalWorkflow(true);
}

// 承認フロー(承認者1人)を定義し、承認者ユーザーを作る
async function seedApproverFlow() {
  await seedRole("approver_role");
  await seedUser("approver-1");
  await seedUserRole("approver-1", "approver_role");
  await seedApprovalFlow("flow-1", "sales_orders", [{ order: 1, roleId: "approver_role" }]);
}

// 申請者が受注Aの明細を2個に入れ替えて保存する(DRAFTのまま保存。引当は作らない)
async function putOrderAWithQuantity2() {
  const res = await callUpdateOrder("ORD-A", "applicant-1", {
    title: "受注ORD-A(修正)",
    partnerId: "partner-1",
    orderDate: "2026-12-01",
    items: [{ itemId: "ITEM-X", itemName: "テスト品目X", quantity: 2, unitPrice: 1000, inputType: "MASTER" }],
    attachments: [],
  });
  expect(res.status).toBe(200);
}

beforeEach(async () => {
  await db.delete(schema.salesOrderHistoryLogs);
  await db.delete(schema.salesOrderAttachments);
  await db.delete(schema.itemShipmentItems);
  await db.delete(schema.itemShipmentHeaders);
  await db.delete(schema.itemShipmentInstructionItems);
  await db.delete(schema.itemShipmentInstructions);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.itemStockReservations);
  await db.delete(schema.salesOrderItemReservations);
  await db.delete(schema.warehouseStockReservations);
  await db.delete(schema.stocks);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  // journal_posting_rulesがaccountsをFK参照するため、accountsの削除より先に消す必要がある
  await db.delete(schema.journalPostingEvents);
  await db.delete(schema.journalPostingRules);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.departments);
  await db.delete(schema.partners);
  await db.delete(schema.roles);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.delete("config");

  await seedUser("applicant-1");
  await seedPartner("partner-1");
});

describe("BUG-168: 受注の引当が解放された時、受注に引当・バックオーダーが残らない", () => {
  it("申請の開始に失敗すると(承認フロー未定義)、受注Aの引当の記録・バックオーダーは残らず、その後の保存でも引当が二重に解放されない", async () => {
    await setupBWithReservation();
    await setupOrderA(2);

    const submitRes = await callSubmitForApproval("ORD-A", "applicant-1");
    expect(submitRes.status).toBe(400);
    expect((await findOrder("ORD-A"))?.status).toBe("DRAFT");
    expect(await findReservedQuantity("ITEM-X")).toBe(3);
    expect(await findLedgerRowsOfOrder("ORD-A")).toHaveLength(0);
    expect(await findOrderItemBackorder("ORD-A")).toBe(0);

    await putOrderAWithQuantity2();
    expect(await findReservedQuantity("ITEM-X")).toBe(3);
    expect(await findLedgerRowsOfOrder("ORD-A")).toHaveLength(0);
    // 他の受注Bの引当(3個)は残る
    const bLedger = await findLedgerRowsOfOrder("ORD-B");
    expect(bLedger.reduce((s, r) => s + r.reservedQuantity, 0)).toBe(3);
  });

  it("申請の開始に失敗し在庫が不足していた場合(A=9、残り7しか無い)、確保した分の引当の記録と、バックオーダーは残らない", async () => {
    await setupBWithReservation();
    await setupOrderA(9);

    const submitRes = await callSubmitForApproval("ORD-A", "applicant-1");
    expect(submitRes.status).toBe(400);
    expect((await findOrder("ORD-A"))?.status).toBe("DRAFT");
    expect(await findReservedQuantity("ITEM-X")).toBe(3);
    expect(await findLedgerRowsOfOrder("ORD-A")).toHaveLength(0);
    expect(await findOrderItemBackorder("ORD-A")).toBe(0);
  });

  it("申請が承認待ちになった後に差戻しされると、受注Aの引当は解放され、その後の保存で引当は戻らない", async () => {
    await setupBWithReservation();
    await setupOrderA(2);
    await seedApproverFlow();

    const submitRes = await callSubmitForApproval("ORD-A", "applicant-1");
    expect(submitRes.status).toBe(200);
    expect((await findOrder("ORD-A"))?.status).toBe("PENDING_APPROVAL");
    expect(await findReservedQuantity("ITEM-X")).toBe(5);
    expect(await findLedgerRowsOfOrder("ORD-A")).toHaveLength(1);

    const { requestId, logId } = await findPendingRequestAndLog("ORD-A");
    const remandRes = await callRemandTask({ logId: logId!, requestId: requestId!, userId: "approver-1" });
    expect(remandRes.status).toBe(200);
    expect((await findOrder("ORD-A"))?.status).toBe("DRAFT");
    expect(await findReservedQuantity("ITEM-X")).toBe(3);
    expect(await findLedgerRowsOfOrder("ORD-A")).toHaveLength(0);
    expect(await findOrderItemBackorder("ORD-A")).toBe(0);

    await putOrderAWithQuantity2();
    expect(await findReservedQuantity("ITEM-X")).toBe(3);
    expect(await findLedgerRowsOfOrder("ORD-A")).toHaveLength(0);
  });

  it("差戻しされた受注を再申請すると、引当は1回分だけ確保され、引当の記録も重複しない", async () => {
    await setupBWithReservation();
    await setupOrderA(2);
    await seedApproverFlow();

    await callSubmitForApproval("ORD-A", "applicant-1");
    const first = await findPendingRequestAndLog("ORD-A");
    const remandRes = await callRemandTask({ logId: first.logId!, requestId: first.requestId!, userId: "approver-1" });
    expect(remandRes.status).toBe(200);

    const resubmitRes = await callSubmitForApproval("ORD-A", "applicant-1");
    expect(resubmitRes.status).toBe(200);
    expect(await findReservedQuantity("ITEM-X")).toBe(5);
    const ledger = await findLedgerRowsOfOrder("ORD-A");
    expect(ledger).toHaveLength(1);
    expect(ledger[0].reservedQuantity).toBe(2);
  });

  it("申請者が申請を取り下げると、受注Aの引当は解放され、その後の保存で引当は戻らない", async () => {
    await setupBWithReservation();
    await setupOrderA(2);
    await seedApproverFlow();

    await callSubmitForApproval("ORD-A", "applicant-1");
    const { logId } = await findPendingRequestAndLog("ORD-A");
    const cancelRes = await callCancelTask({ targetId: "ORD-A", logId: logId!, userId: "applicant-1" });
    expect(cancelRes.status).toBe(200);
    expect((await findOrder("ORD-A"))?.status).toBe("DRAFT");
    expect(await findReservedQuantity("ITEM-X")).toBe(3);
    expect(await findLedgerRowsOfOrder("ORD-A")).toHaveLength(0);

    await putOrderAWithQuantity2();
    expect(await findReservedQuantity("ITEM-X")).toBe(3);
    expect(await findLedgerRowsOfOrder("ORD-A")).toHaveLength(0);
  });

  it("一括差戻しでも、受注Aの引当は解放され、引当の記録は残らない", async () => {
    await setupBWithReservation();
    await setupOrderA(2);
    await seedApproverFlow();

    await callSubmitForApproval("ORD-A", "applicant-1");
    const { logId } = await findPendingRequestAndLog("ORD-A");
    const bulkRes = await callBulkRemand({ logIds: [logId!], userId: "approver-1", comment: "差戻し" });
    expect(bulkRes.status).toBe(200);
    expect((await findOrder("ORD-A"))?.status).toBe("DRAFT");
    expect(await findReservedQuantity("ITEM-X")).toBe(3);
    expect(await findLedgerRowsOfOrder("ORD-A")).toHaveLength(0);
    expect(await findOrderItemBackorder("ORD-A")).toBe(0);
  });
});
