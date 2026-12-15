// BUG-164: 承認済みの受注への変更申請(承認後の変更)で、明細が100行を超える場合の確認。
// 件数5と120で、登録 → 申請 → 承認(APPROVED)の後、明細を入れ替える変更申請 → 承認(明細が反映)、
// 別の変更申請 → 取下げ(明細は変わらない)を確かめる。操作ごとに it を分ける。
import { describe, it, expect, beforeAll } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq, and } from "drizzle-orm";
import * as schema from "../../db/schema";
import { asUserWithScreenPermissions, sessionCookieOf, SALES_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { workflowTasksRouter } from "./workflow-tasks/index";
import { salesOrdersRouter } from "../sales/orders/index";

const db = drizzle(env.DB, { schema });
const now = new Date("2026-12-01T00:00:00Z");
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };
const APPLICANT = "user-001";
const APPROVER = "approver-1";

type Api = { request: (input: string, init?: RequestInit, e?: unknown, ctx?: ExecutionContext) => Promise<Response> | Response };

async function send(api: Api, path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await api.request(path, init, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function sendAs(userId: string, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Cookie", await sessionCookieOf(userId, "general_user"));
  return send(workflowTasksRouter as unknown as Api, path, { ...init, headers });
}

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function formOf(key: string, payload: unknown, method: "POST" | "PUT"): RequestInit {
  const fd = new FormData();
  fd.set(key, JSON.stringify(payload));
  return { method, body: fd };
}

function makeItems(n: number, qty: number, prefix = "ITM") {
  return Array.from({ length: n }, (_, i) => ({ itemId: `${prefix}-${String(i + 1).padStart(3, "0")}`, itemName: `品目${i + 1}`, quantity: qty, unitPrice: 100, costPrice: 50, unitCode: "PCS" }));
}

async function resetAll() {
  for (const t of [
    schema.masterApprovalContexts,
    schema.workflowLogs,
    schema.masterApprovalRequests,
    schema.approvalFlowSteps,
    schema.approvalFlows,
    schema.userRoles,
    schema.roles,
    schema.salesOrderHistoryLogs,
    schema.salesOrderAttachments,
    schema.salesInvoiceItems,
    schema.salesInvoices,
    schema.salesOrderItemReservations,
    schema.warehouseStockReservations,
    schema.salesOrderItems,
    schema.salesOrders,
    schema.departments,
    schema.partners,
    schema.users,
  ] as const) {
    await db.delete(t);
  }
  await db.insert(schema.users).values([
    { id: APPLICANT, employeeNumber: "EMP001", email: "t@example.com", name: "申請者", createdAt: now, updatedAt: now },
    { id: APPROVER, employeeNumber: "EMP-AP", email: "ap@example.com", name: "承認者", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", ...audit });
  await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
  await db.insert(schema.userRoles).values({ userId: APPROVER, roleId: "approver_role", departmentSurrogateId: null });
  await db.insert(schema.approvalFlows).values({ id: "flow-so", name: "flow-so", requestType: "sales_orders", minAmount: 0, maxAmount: 999999999, isActive: true });
  await db.insert(schema.approvalFlowSteps).values({ id: "flow-so-step-1", flowId: "flow-so", stepOrder: 1, approverRoleId: "approver_role" });
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_sales_order_approval_enabled: true }));
}

const salesOrdersApi = asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES);

async function approveLatest(targetId: string, requestType: string) {
  const reqs = await db.select().from(schema.masterApprovalRequests).where(and(eq(schema.masterApprovalRequests.targetId, targetId), eq(schema.masterApprovalRequests.requestType, requestType)));
  const pending = reqs.filter((r) => r.status === "PENDING");
  const req = pending[pending.length - 1];
  const logs = await db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.targetId, targetId));
  return { req, logs };
}

for (const n of [5, 120]) {
  describe(`承認済みの受注(明細${n}行)への変更申請`, () => {
    const id = `SOC-${n}`;
    beforeAll(async () => {
      await resetAll();
    });

    it(`受注${n}行(数量2)を登録 → 承認 → 状態は承認済み`, async () => {
      const reg = await send(salesOrdersApi, "/register", formOf("orderData", { id, partnerId: "P-1", orderDate: "2026-12-01", items: makeItems(n, 2) }, "POST"));
      expect(reg.status, await reg.clone().text()).toBe(200);
      const sub = await send(salesOrdersApi, `/${id}/submit-for-approval`, { method: "POST" });
      expect(sub.status, await sub.clone().text()).toBe(200);
      const { req, logs } = await approveLatest(id, "REGISTER");
      const ap = await sendAs(APPROVER, "/approve", jsonInit("POST", { logId: logs[0].id, requestId: req!.id, userId: APPROVER }));
      expect(ap.status, await ap.clone().text()).toBe(200);
      const order = await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, id)).get();
      expect(order?.status).toBe("APPROVED");
    });

    it(`変更申請(明細${n}行を数量3・品目を入れ替え)→ 申請中。承認 → 明細が${n}行の新しい内容になる`, async () => {
      const header = { partnerId: "P-1", orderDate: "2026-12-05", title: "変更後" };
      const sub = await send(salesOrdersApi, `/${id}/submit-update`, jsonInit("POST", { header, items: makeItems(n, 3, "NEW") }));
      expect(sub.status, await sub.clone().text()).toBe(200);
      const { req, logs } = await approveLatest(id, "UPDATE");
      expect(req, "変更申請が無い").toBeTruthy();
      const ap = await sendAs(APPROVER, "/approve", jsonInit("POST", { logId: logs[logs.length - 1].id, requestId: req!.id, userId: APPROVER }));
      expect(ap.status, await ap.clone().text()).toBe(200);
      const items = await db.select().from(schema.salesOrderItems).where(eq(schema.salesOrderItems.salesOrderId, id));
      expect(items).toHaveLength(n);
      expect(items.every((it) => it.quantity === 3 && it.itemId!.startsWith("NEW-"))).toBe(true);
    });

    it(`別の変更申請(明細${n}行)→ 取下げ → 明細は変わらない`, async () => {
      const sub = await send(salesOrdersApi, `/${id}/submit-update`, jsonInit("POST", { header: { partnerId: "P-1", orderDate: "2026-12-06" }, items: makeItems(n, 9, "DEL") }));
      expect(sub.status, await sub.clone().text()).toBe(200);
      const { req, logs } = await approveLatest(id, "UPDATE");
      const cancel = await sendAs(APPLICANT, "/cancel", jsonInit("POST", { targetId: id, logId: logs[logs.length - 1].id, userId: APPLICANT }));
      expect(cancel.status, await cancel.clone().text()).toBe(200);
      const items = await db.select().from(schema.salesOrderItems).where(eq(schema.salesOrderItems.salesOrderId, id));
      expect(items).toHaveLength(n);
      expect(items.every((it) => it.quantity === 3 && it.itemId!.startsWith("NEW-"))).toBe(true);
      void req;
    });
  });
}
