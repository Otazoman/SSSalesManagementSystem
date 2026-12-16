// BUG-164: 承認(ワークフロー有効)で明細が100行を超える伝票の確認。
// 見積・受注・発注・購買申請・売上・仕入の明細5行と120行で、申請 → 申請の詳細(プレビュー) → 承認、
// 差戻し・取下げの流れを確かめる。操作ごとに it を分け、伝票の状態と申請の状態を見る。
import { describe, it, expect, beforeAll } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import { asUserWithScreenPermissions, sessionCookieOf, SALES_SCREEN_RESOURCES, PURCHASE_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { workflowTasksRouter } from "./workflow-tasks/index";
import { quotesRouter } from "../sales/quotes/index";
import { salesOrdersRouter } from "../sales/orders/index";
import { salesInvoicesRouter } from "../sales/invoices/index";
import { purchaseOrdersRouter } from "../purchase/orders/index";
import { purchaseRequisitionsRouter } from "../purchase/requisitions/index";
import { purchaseRecognitionsRouter } from "../purchase/recognitions/index";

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

function makeItems(n: number, qty: number, extra: Record<string, unknown> = {}) {
  return Array.from({ length: n }, (_, i) => ({
    itemId: `ITM-${String(i + 1).padStart(3, "0")}`,
    itemName: `品目${i + 1}`,
    quantity: qty,
    unitPrice: 100,
    costPrice: 50,
    unitCode: "PCS",
    ...extra,
  }));
}

const ALL_FLAGS = {
  is_quote_approval_enabled: true,
  is_sales_order_approval_enabled: true,
  is_purchase_order_approval_enabled: true,
  is_purchase_requisition_approval_enabled: true,
  is_sales_approval_enabled: true,
  is_purchase_approval_enabled: true,
};

// 承認フローの申請種別(仕入の承認は purchase_receipts。対象種別は purchase_recognitions)
const FLOW_TYPES = ["sales_quotes", "sales_orders", "purchase_orders", "purchase_requisitions", "sales_invoices", "purchase_receipts"];

async function resetAll() {
  for (const t of [
    schema.workflowLogs,
    schema.masterApprovalRequests,
    schema.masterApprovalContexts,
    schema.approvalFlowSteps,
    schema.approvalFlows,
    schema.userRoles,
    schema.roles,
    schema.salesOrderHistoryLogs,
    schema.salesOrderAttachments,
    schema.salesInvoiceItems,
    schema.salesInvoices,
    schema.purchaseRecognitionItems,
    schema.purchaseRecognitions,
    schema.salesOrderItems,
    schema.salesOrders,
    schema.quoteItems,
    schema.quoteAttachments,
    schema.quotes,
    schema.orderItems,
    schema.orders,
    schema.purchaseRequestItems,
    schema.purchaseRequests,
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
  await db.insert(schema.departments).values({ surrogateId: "dept-a", id: "D001", name: "資材部", validFrom: now, ...audit });
  await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
  await db.insert(schema.userRoles).values({ userId: APPROVER, roleId: "approver_role", departmentSurrogateId: null });
  for (const t of FLOW_TYPES) {
    await db.insert(schema.approvalFlows).values({ id: `flow-${t}`, name: `flow-${t}`, requestType: t, minAmount: 0, maxAmount: 999999999, isActive: true });
    await db.insert(schema.approvalFlowSteps).values({ id: `flow-${t}-step-1`, flowId: `flow-${t}`, stepOrder: 1, approverRoleId: "approver_role" });
  }
  await env.COMPANY_SETTINGS.put("config", JSON.stringify(ALL_FLAGS));
}

type Doc = {
  doc: string;
  api: Api;
  key: string;
  table: any;
  flowType: string;
  targetType: string;
  prefix: string;
  header: (day: string) => Record<string, unknown>;
  itemExtra?: Record<string, unknown>;
};

const requisitionsApi = asUserWithScreenPermissions(purchaseRequisitionsRouter, PURCHASE_SCREEN_RESOURCES);

const docs: Doc[] = [
  { doc: "見積", api: asUserWithScreenPermissions(quotesRouter, SALES_SCREEN_RESOURCES), key: "quoteData", table: schema.quotes, flowType: "sales_quotes", targetType: "sales_quotes", prefix: "QT", header: (d) => ({ partnerId: "P-1", quoteDate: d }) },
  { doc: "受注", api: asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES), key: "orderData", table: schema.salesOrders, flowType: "sales_orders", targetType: "sales_orders", prefix: "SO", header: (d) => ({ partnerId: "P-1", orderDate: d }) },
  { doc: "発注", api: asUserWithScreenPermissions(purchaseOrdersRouter, PURCHASE_SCREEN_RESOURCES), key: "orderData", table: schema.orders, flowType: "purchase_orders", targetType: "purchase_orders", prefix: "PO", header: (d) => ({ partnerId: "P-1", orderDate: d }) },
  { doc: "購買申請", api: asUserWithScreenPermissions(purchaseRequisitionsRouter, PURCHASE_SCREEN_RESOURCES), key: "requisitionData", table: schema.purchaseRequests, flowType: "purchase_requisitions", targetType: "purchase_requisitions", prefix: "PR", header: (d) => ({ title: `承認${d}`, partnerId: "P-1", departmentSurrogateId: "dept-a", requestType: "ONE_TIME" }), itemExtra: { estimatedUnitPrice: 100 } },
  { doc: "売上", api: asUserWithScreenPermissions(salesInvoicesRouter, SALES_SCREEN_RESOURCES), key: "invoiceData", table: schema.salesInvoices, flowType: "sales_invoices", targetType: "sales_invoices", prefix: "SI", header: (d) => ({ partnerId: "P-1", invoiceDate: d, documentType: "SALE" }) },
  { doc: "仕入", api: asUserWithScreenPermissions(purchaseRecognitionsRouter, PURCHASE_SCREEN_RESOURCES), key: "recognitionData", table: schema.purchaseRecognitions, flowType: "purchase_receipts", targetType: "purchase_recognitions", prefix: "PRC", header: (d) => ({ partnerId: "P-1", recognitionDate: d }) },
];

async function statusOf(table: any, id: string): Promise<string | undefined> {
  const row = await db.select({ status: table.status }).from(table).where(eq(table.id, id)).get();
  return row?.status;
}

async function requestsOf(targetId: string) {
  return db.select().from(schema.masterApprovalRequests).where(eq(schema.masterApprovalRequests.targetId, targetId));
}

async function logsOf(targetId: string) {
  return db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.targetId, targetId));
}

for (const n of [5, 120]) {
  for (const cfg of docs) {
    describe(`承認 ${cfg.doc} 明細${n}行`, () => {
      const id = `${cfg.prefix}-${n}`;
      const remandId = `${cfg.prefix}-${n}-R`;
      const cancelId = `${cfg.prefix}-${n}-C`;
      beforeAll(async () => {
        await resetAll();
      });

      if (cfg.doc === "発注") {
        it(`準備: 購買申請${n}行を承認済みにして明細IDを取得`, async () => {
          const reqId = `PR-SRC-${n}`;
          const reg = await send(requisitionsApi, "/register", formOf("requisitionData", { id: reqId, title: `承認元${n}`, partnerId: "P-1", departmentSurrogateId: "dept-a", requestType: "ONE_TIME", items: makeItems(n, 2, { estimatedUnitPrice: 100 }) }, "POST"));
          expect(reg.status, await reg.clone().text()).toBe(200);
          const sub = await send(requisitionsApi, `/${reqId}/submit-for-approval`, { method: "POST" });
          expect(sub.status, await sub.clone().text()).toBe(200);
          const reqs = await requestsOf(reqId);
          const logs = await logsOf(reqId);
          const ap = await sendAs(APPROVER, "/approve", jsonInit("POST", { logId: logs[0].id, requestId: reqs[0].id, userId: APPROVER }));
          expect(ap.status, await ap.clone().text()).toBe(200);
          const det = await send(requisitionsApi, `/${reqId}`);
          expect(det.status).toBe(200);
          reqItems = ((await det.json()) as { items: Array<{ id: string; itemId: string }> }).items;
          expect(reqItems).toHaveLength(n);
        });
      }

      // 発注は承認済みの購買申請を選んで作る(承認機能が有効な時の決まり)。購買申請の明細IDを準備する
      let reqItems: Array<{ id: string; itemId: string }> = [];
      const register = (docId: string) => {
        const extra = cfg.doc === "発注" ? { requestId: `PR-SRC-${n}`, items: reqItems.map((r) => ({ itemId: r.itemId, itemName: r.itemId, quantity: 2, unitPrice: 100, unitCode: "PCS", purchaseRequestItemId: r.id })) } : {};
        return send(cfg.api, "/register", formOf(cfg.key, { id: docId, ...cfg.header("2026-12-01"), items: makeItems(n, 2, cfg.itemExtra), ...extra }, "POST"));
      };

      it(`登録(${n}行)→ 申請 → 状態は承認申請中`, async () => {
        const reg = await register(id);
        expect(reg.status, await reg.clone().text()).toBe(200);
        const sub = await send(cfg.api, `/${id}/submit-for-approval`, { method: "POST" });
        expect(sub.status, await sub.clone().text()).toBe(200);
        expect(await statusOf(cfg.table, id)).toBe("PENDING_APPROVAL");
        const reqs = await requestsOf(id);
        expect(reqs).toHaveLength(1);
        expect(reqs[0].targetType).toBe(cfg.targetType);
      });

      it(`申請の詳細(プレビュー)→ 200`, async () => {
        const logs = await logsOf(id);
        expect(logs.length).toBeGreaterThan(0);
        const res = await sendAs(APPLICANT, `/history/${logs[0].id}/detail`);
        expect(res.status, await res.clone().text()).toBe(200);
      });

      it(`承認 → 状態は承認済み(APPROVED)`, async () => {
        const reqs = await requestsOf(id);
        const logs = await logsOf(id);
        const res = await sendAs(APPROVER, "/approve", jsonInit("POST", { logId: logs[0].id, requestId: reqs[0].id, userId: APPROVER }));
        expect(res.status, await res.clone().text()).toBe(200);
        expect(await statusOf(cfg.table, id)).toBe("APPROVED");
        const reqsAfter = await requestsOf(id);
        expect(reqsAfter[0].status).not.toBe("PENDING");
      });

      it(`差戻し(${n}行)→ 状態は下書きに戻る`, async () => {
        const reg = await register(remandId);
        expect(reg.status, await reg.clone().text()).toBe(200);
        const sub = await send(cfg.api, `/${remandId}/submit-for-approval`, { method: "POST" });
        expect(sub.status, await sub.clone().text()).toBe(200);
        const reqs = await requestsOf(remandId);
        const logs = await logsOf(remandId);
        const res = await sendAs(APPROVER, "/remand", jsonInit("POST", { logId: logs[0].id, requestId: reqs[0].id, userId: APPROVER, comment: "差戻し確認" }));
        expect(res.status, await res.clone().text()).toBe(200);
        expect(await statusOf(cfg.table, remandId)).toBe("DRAFT");
      });

      it(`取下げ(${n}行)→ 状態は下書きに戻る`, async () => {
        const reg = await register(cancelId);
        expect(reg.status, await reg.clone().text()).toBe(200);
        const sub = await send(cfg.api, `/${cancelId}/submit-for-approval`, { method: "POST" });
        expect(sub.status, await sub.clone().text()).toBe(200);
        const logs = await logsOf(cancelId);
        const res = await sendAs(APPLICANT, "/cancel", jsonInit("POST", { targetId: cancelId, logId: logs[0].id, userId: APPLICANT }));
        expect(res.status, await res.clone().text()).toBe(200);
        expect(await statusOf(cfg.table, cancelId)).toBe("DRAFT");
      });
    });
  }
}
