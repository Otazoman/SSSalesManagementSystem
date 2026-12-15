// BUG-164: 別々の品目120件(品目ごとに科目を引く)の売上・仕入を、承認してから仕訳にする確認。
// 件数5と120で、登録 → 申請 → 承認 → 伝票を選んで仕訳にする(/admin/journal-sources/post)を行い、
// 借方・貸方の行が品目ごとの科目で、金額が伝票と一致することを確かめる。
import { describe, it, expect, beforeAll } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema";
import * as journalSchema from "../db/journal-schema";
import { asUserWithScreenPermissions, sessionCookieOf, SALES_SCREEN_RESOURCES, PURCHASE_SCREEN_RESOURCES, ACCOUNTING_SCREEN_RESOURCES } from "../../test/support/screen-permission";
import { workflowTasksRouter } from "./workflow/workflow-tasks/index";
import { salesInvoicesRouter } from "./sales/invoices/index";
import { purchaseRecognitionsRouter } from "./purchase/recognitions/index";
import { journalSourcesRouter } from "./admin/journal-sources/index";

const db = drizzle(env.DB, { schema });
const journalDb = drizzle(env.DB_JOURNAL, { schema: journalSchema });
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

// 品目ごとに別の科目を持つ(ACC-001 〜)。品目マスタの科目から仕訳の科目を引く
function accountOf(i: number) {
  return `A${String(i + 1).padStart(4, "0")}`;
}

async function resetAll(n: number) {
  for (const t of [
    schema.workflowLogs,
    schema.masterApprovalRequests,
    schema.masterApprovalContexts,
    schema.approvalFlowSteps,
    schema.approvalFlows,
    schema.userRoles,
    schema.roles,
    schema.salesInvoiceItems,
    schema.salesInvoices,
    schema.purchaseRecognitionItems,
    schema.purchaseRecognitions,
    schema.journalPostingEvents,
    schema.journalPostingRules,
    schema.items,
    schema.accounts,
    schema.partners,
    schema.users,
  ] as const) {
    await db.delete(t);
  }
  await journalDb.delete(journalSchema.journalLines);
  await journalDb.delete(journalSchema.journalBatches);

  await db.insert(schema.users).values([
    { id: APPLICANT, employeeNumber: "EMP001", email: "t@example.com", name: "申請者", createdAt: now, updatedAt: now },
    { id: APPROVER, employeeNumber: "EMP-AP", email: "ap@example.com", name: "承認者", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
  await db.insert(schema.userRoles).values({ userId: APPROVER, roleId: "approver_role", departmentSurrogateId: null });
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", ...audit });
  await db.insert(schema.units).values({ code: "PCS", name: "PCS", ...audit }).onConflictDoNothing();
  const accountRows = [
    { code: "1131", name: "売掛金", status: "active", ...audit },
    { code: "2301", name: "仮受消費税", status: "active", ...audit },
    { code: "2101", name: "買掛金", status: "active", ...audit },
    { code: "1151", name: "前渡金", status: "active", ...audit },
    { code: "2201", name: "前受金", status: "active", ...audit },
    { code: "1181", name: "仮払消費税", status: "active", ...audit },
    { code: "4101", name: "売上高", status: "active", ...audit },
    { code: "5101", name: "仕入高", status: "active", ...audit },
    ...Array.from({ length: n }, (_, i) => ({ code: accountOf(i), name: `科目${i + 1}`, status: "active", ...audit })),
  ];
  // D1 は1文の変数の上限があるため、科目は小分けに入れる
  for (let k = 0; k < accountRows.length; k += 10) {
    await db.insert(schema.accounts).values(accountRows.slice(k, k + 10));
  }
  // 品目の数だけ、品目ごとに科目を引く品目を作る
  for (let i = 0; i < n; i += 50) {
    await db.batch(
      Array.from({ length: Math.min(50, n - i) }, (_, k) => {
        const idx = i + k;
        return db.insert(schema.items).values({ id: `ITM-${String(idx + 1).padStart(3, "0")}`, name: `品目${idx + 1}`, baseUnitCode: "PCS", accountCode: accountOf(idx), isSales: true, isPurchased: true, taxCategoryCode: "TAX_10", ...audit }) as any;
      }) as any,
    );
  }
  await db.insert(schema.journalPostingRules).values([
    { eventType: "SALES", receivableAccountCode: "1131", advanceReceivedAccountCode: "2201", taxAccountCode: "2301", variableAccountFallbackCode: "4101", enabled: true },
    { eventType: "PURCHASE", payableAccountCode: "2101", prepaidAccountCode: "1151", taxAccountCode: "1181", variableAccountFallbackCode: "5101", enabled: true },
  ]);
  await db.insert(schema.approvalFlows).values([
    { id: "flow-sales", name: "flow-sales", requestType: "sales_invoices", minAmount: 0, maxAmount: 999999999, isActive: true },
    { id: "flow-purchase", name: "flow-purchase", requestType: "purchase_receipts", minAmount: 0, maxAmount: 999999999, isActive: true },
  ]);
  await db.insert(schema.approvalFlowSteps).values([
    { id: "flow-sales-step-1", flowId: "flow-sales", stepOrder: 1, approverRoleId: "approver_role" },
    { id: "flow-purchase-step-1", flowId: "flow-purchase", stepOrder: 1, approverRoleId: "approver_role" },
  ]);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_sales_approval_enabled: true, is_purchase_approval_enabled: true }));
}

function itemLines(n: number, extra: Record<string, unknown>) {
  return Array.from({ length: n }, (_, i) => ({
    itemId: `ITM-${String(i + 1).padStart(3, "0")}`,
    itemName: `品目${i + 1}`,
    quantity: 1,
    unitPrice: 1000,
    unitCode: "PCS",
    ...extra,
  }));
}

const salesApi = asUserWithScreenPermissions(salesInvoicesRouter, SALES_SCREEN_RESOURCES);
const recognitionsApi = asUserWithScreenPermissions(purchaseRecognitionsRouter, PURCHASE_SCREEN_RESOURCES);
const journalApi = asUserWithScreenPermissions(journalSourcesRouter, ACCOUNTING_SCREEN_RESOURCES);

async function requestsOf(targetId: string) {
  return db.select().from(schema.masterApprovalRequests).where(eq(schema.masterApprovalRequests.targetId, targetId));
}
async function logsOf(targetId: string) {
  return db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.targetId, targetId));
}

// 仕訳の行を、伝票(sourceRefId)の仕訳の batch から集める
async function journalOf(sourceRefId: string) {
  const batches = await journalDb.select().from(journalSchema.journalBatches);
  const batch = batches.find((b) => b.sourceRefId === sourceRefId);
  if (!batch) return null;
  const lines = (await journalDb.select().from(journalSchema.journalLines)).filter((l) => l.batchId === batch.id);
  return { batch, lines };
}

for (const n of [5, 120]) {
  describe(`品目${n}件の売上を承認して仕訳にする`, () => {
    const id = `JS-SI-${n}`;
    beforeAll(async () => {
      await resetAll(n);
    });

    it(`売上${n}行を登録 → 承認を申請 → 承認 → 状態は承認済み`, async () => {
      const reg = await send(salesApi, "/register", formOf("invoiceData", { id, partnerId: "P-1", invoiceDate: "2026-12-01", documentType: "SALE", items: itemLines(n, {}) }, "POST"));
      expect(reg.status, await reg.clone().text()).toBe(200);
      const sub = await send(salesApi, `/${id}/submit-for-approval`, { method: "POST" });
      expect(sub.status, await sub.clone().text()).toBe(200);
      const reqs = await requestsOf(id);
      const logs = await logsOf(id);
      const ap = await sendAs(APPROVER, "/approve", jsonInit("POST", { logId: logs[0].id, requestId: reqs[0].id, userId: APPROVER }));
      expect(ap.status, await ap.clone().text()).toBe(200);
      const inv = await db.select().from(schema.salesInvoices).where(eq(schema.salesInvoices.id, id)).get();
      expect(inv?.status).toBe("APPROVED");
    });

    it(`承認済みの売上${n}行を仕訳にする → 品目ごとの科目で貸方が並び、借方は売掛金の合計`, async () => {
      const res = await send(journalApi, "/post", jsonInit("POST", { kind: "sales_invoice", sourceRefId: id }));
      expect(res.status, await res.clone().text()).toBe(200);
      const body = (await res.json()) as { success?: boolean; message?: string };
      expect(body.success, JSON.stringify(body)).toBe(true);
      const j = await journalOf(id);
      expect(j, "仕訳の batch が無い").not.toBeNull();
      const inv = await db.select().from(schema.salesInvoices).where(eq(schema.salesInvoices.id, id)).get();
      const debitTotal = j!.lines.filter((l) => l.side === "DEBIT").reduce((s, l) => s + l.amount, 0);
      const creditTotal = j!.lines.filter((l) => l.side === "CREDIT").reduce((s, l) => s + l.amount, 0);
      expect(debitTotal).toBe(creditTotal);
      expect(debitTotal).toBe(inv!.totalAmount);
      // 品目ごとの科目: 各品目の科目に 1,000 円ずつ貸方が立つ
      for (let i = 0; i < n; i++) {
        const credit = j!.lines.filter((l) => l.side === "CREDIT" && l.accountCode === accountOf(i));
        expect(credit.reduce((s, l) => s + l.amount, 0), `品目${i + 1}の科目`).toBe(1000);
      }
    });
  });

  describe(`品目${n}件の仕入を承認して仕訳にする`, () => {
    const id = `JS-PRC-${n}`;
    beforeAll(async () => {
      await resetAll(n);
    });

    it(`仕入${n}行を登録 → 承認を申請 → 承認 → 状態は承認済み`, async () => {
      const reg = await send(recognitionsApi, "/register", formOf("recognitionData", { id, partnerId: "P-1", recognitionDate: "2026-12-01", items: itemLines(n, {}) }, "POST"));
      expect(reg.status, await reg.clone().text()).toBe(200);
      const sub = await send(recognitionsApi, `/${id}/submit-for-approval`, { method: "POST" });
      expect(sub.status, await sub.clone().text()).toBe(200);
      const reqs = await requestsOf(id);
      const logs = await logsOf(id);
      const ap = await sendAs(APPROVER, "/approve", jsonInit("POST", { logId: logs[0].id, requestId: reqs[0].id, userId: APPROVER }));
      expect(ap.status, await ap.clone().text()).toBe(200);
      const rec = await db.select().from(schema.purchaseRecognitions).where(eq(schema.purchaseRecognitions.id, id)).get();
      expect(rec?.status).toBe("APPROVED");
    });

    it(`承認済みの仕入${n}行を仕訳にする → 品目ごとの科目で借方が並び、貸方は買掛金の合計`, async () => {
      const res = await send(journalApi, "/post", jsonInit("POST", { kind: "purchase_recognition", sourceRefId: id }));
      expect(res.status, await res.clone().text()).toBe(200);
      const body = (await res.json()) as { success?: boolean; message?: string };
      expect(body.success, JSON.stringify(body)).toBe(true);
      const j = await journalOf(id);
      expect(j, "仕訳の batch が無い").not.toBeNull();
      const rec = await db.select().from(schema.purchaseRecognitions).where(eq(schema.purchaseRecognitions.id, id)).get();
      const debitTotal = j!.lines.filter((l) => l.side === "DEBIT").reduce((s, l) => s + l.amount, 0);
      const creditTotal = j!.lines.filter((l) => l.side === "CREDIT").reduce((s, l) => s + l.amount, 0);
      expect(debitTotal).toBe(creditTotal);
      expect(creditTotal).toBe(rec!.totalAmount);
      for (let i = 0; i < n; i++) {
        const debit = j!.lines.filter((l) => l.side === "DEBIT" && l.accountCode === accountOf(i));
        expect(debit.reduce((s, l) => s + l.amount, 0), `品目${i + 1}の科目`).toBe(1000);
      }
    });
  });
}
