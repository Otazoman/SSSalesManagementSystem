// BUG-164: 入庫・出庫の承認(承認機能 ON)で明細が100行を超える場合の確認。
// 件数5と120で、入庫の確定 → 承認 → 在庫に反映、出庫の確定 → 承認 → 在庫から減る、を確かめる。
import { describe, it, expect, beforeAll } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq, and } from "drizzle-orm";
import * as schema from "../../db/schema";
import { asUserWithScreenPermissions, sessionCookieOf, INVENTORY_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { workflowTasksRouter } from "./workflow-tasks/index";
import { stockReceiptsRouter } from "../inventory/receipts/index";
import { stockShipmentsRouter } from "../inventory/shipments/index";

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

async function insertAll(table: any, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 50) {
    await db.batch(rows.slice(i, i + 50).map((r) => db.insert(table).values(r as any)) as any);
  }
}

async function resetAll(n: number) {
  for (const t of [
    schema.masterApprovalContexts,
    schema.workflowLogs,
    schema.masterApprovalRequests,
    schema.approvalFlowSteps,
    schema.approvalFlows,
    schema.userRoles,
    schema.roles,
    schema.itemShipmentItems,
    schema.itemShipmentHeaders,
    schema.itemReceiptItems,
    schema.itemReceiptHeaders,
    schema.stockTransactions,
    schema.stocks,
    schema.locations,
    schema.warehouses,
    schema.items,
    schema.accounts,
    schema.units,
    schema.partners,
    schema.users,
  ] as const) {
    await db.delete(t);
  }
  await db.insert(schema.users).values([
    { id: APPLICANT, employeeNumber: "EMP001", email: "t@example.com", name: "申請者", createdAt: now, updatedAt: now },
    { id: APPROVER, employeeNumber: "EMP-AP", email: "ap@example.com", name: "承認者", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
  await db.insert(schema.userRoles).values({ userId: APPROVER, roleId: "approver_role", departmentSurrogateId: null });
  await db.insert(schema.units).values({ code: "PCS", name: "PCS", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "商品", status: "active", ...audit });
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", ...audit });
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...audit });
  await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "棚A", ...audit });
  await insertAll(schema.items, Array.from({ length: n }, (_, i) => ({ id: `ITM-${String(i + 1).padStart(3, "0")}`, name: `品目${i + 1}`, baseUnitCode: "PCS", accountCode: "ACC1", isSales: true, isPurchased: true, ...audit })));
  await db.insert(schema.approvalFlows).values([
    { id: "flow-rc", name: "flow-rc", requestType: "inventory_receiving", minAmount: 0, maxAmount: 999999999, isActive: true },
    { id: "flow-sh", name: "flow-sh", requestType: "inventory_shipping", minAmount: 0, maxAmount: 999999999, isActive: true },
  ]);
  await db.insert(schema.approvalFlowSteps).values([
    { id: "flow-rc-step-1", flowId: "flow-rc", stepOrder: 1, approverRoleId: "approver_role" },
    { id: "flow-sh-step-1", flowId: "flow-sh", stepOrder: 1, approverRoleId: "approver_role" },
  ]);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_receiving_approval_enabled: true, is_shipping_approval_enabled: true }));
}

const receiptsApi = asUserWithScreenPermissions(stockReceiptsRouter, INVENTORY_SCREEN_RESOURCES);
const shipmentsApi = asUserWithScreenPermissions(stockShipmentsRouter, INVENTORY_SCREEN_RESOURCES);

async function approve(targetId: string, requestType: string) {
  const reqs = await db.select().from(schema.masterApprovalRequests).where(and(eq(schema.masterApprovalRequests.targetId, targetId), eq(schema.masterApprovalRequests.requestType, requestType)));
  const req = reqs.find((r) => r.status === "PENDING");
  const logs = await db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.targetId, targetId));
  expect(req, `申請が無い: ${targetId}`).toBeTruthy();
  return sendAs(APPROVER, "/approve", jsonInit("POST", { logId: logs[0].id, requestId: req!.id, userId: APPROVER }));
}

async function stockTotal(itemPrefix: string) {
  const rows = await db.select().from(schema.stocks);
  return rows.filter((r) => r.itemId.startsWith(itemPrefix)).reduce((s, r) => s + r.quantity, 0);
}

for (const n of [5, 120]) {
  describe(`入庫・出庫の承認 明細${n}行`, () => {
    beforeAll(async () => {
      await resetAll(n);
    });

    it(`入庫${n}行(数量2)を確定 → 承認を申請 → 承認 → 在庫は${n * 2}`, async () => {
      const items = Array.from({ length: n }, (_, i) => ({ itemId: `ITM-${String(i + 1).padStart(3, "0")}`, warehouseId: "WH1", locationId: "LOC1", quantity: 2, accountCode: "ACC1" }));
      const reg = await send(receiptsApi, "/register", jsonInit("POST", { receivedDate: "2026-12-02", partnerId: "P-1", items }));
      expect(reg.status, await reg.clone().text()).toBe(200);
      const body = (await reg.json()) as { headerId?: string };
      const headerRow = await db.select().from(schema.itemReceiptHeaders);
      const header = headerRow.find((h) => h.id === body.headerId) ?? headerRow[0];
      // 入庫の申請中の状態は UNAPPROVED(承認で在庫に反映)
      expect(header?.status).toBe("UNAPPROVED");
      const ap = await approve(header.id, "REGISTER");
      expect(ap.status, await ap.clone().text()).toBe(200);
      expect(await stockTotal("ITM-")).toBe(n * 2);
    });

    it(`出庫${n}行(数量1)を確定 → 承認 → 在庫は${n}に減る`, async () => {
      const items = Array.from({ length: n }, (_, i) => ({ itemId: `ITM-${String(i + 1).padStart(3, "0")}`, locationId: "LOC1", quantity: 1 }));
      const reg = await send(shipmentsApi, "/register", jsonInit("POST", { shippedDate: "2026-12-03", items }));
      expect(reg.status, await reg.clone().text()).toBe(200);
      const body = (await reg.json()) as { headerId?: string; id?: string };
      const headers = await db.select().from(schema.itemShipmentHeaders);
      const header = headers.find((h) => h.id === (body.headerId ?? body.id)) ?? headers[0];
      expect(header?.status).toBe("UNAPPROVED");
      const ap = await approve(header.id, "REGISTER");
      expect(ap.status, await ap.clone().text()).toBe(200);
      expect(await stockTotal("ITM-")).toBe(n);
    });
  });
}
