// BUG-164: 明細が100行を超える引き継ぎ(受注→売上、発注→仕入、購買申請→発注)の確認。
// 明細の出どころ(sourceOrderItemId など)を付けて登録・更新・削除し、残数量と進捗の数量が正しいことを確かめる。
// 件数5と120で、操作ごとに it を分ける。
import { describe, it, expect, beforeAll } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES, PURCHASE_SCREEN_RESOURCES } from "../../test/support/screen-permission";
import { salesOrdersRouter } from "./sales/orders/index";
import { salesInvoicesRouter } from "./sales/invoices/index";
import { purchaseOrdersRouter } from "./purchase/orders/index";
import { purchaseRequisitionsRouter } from "./purchase/requisitions/index";
import { purchaseRecognitionsRouter } from "./purchase/recognitions/index";

const db = drizzle(env.DB, { schema });
const now = new Date("2026-12-01T00:00:00Z");
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };

type Api = { request: (input: string, init?: RequestInit, e?: unknown, ctx?: ExecutionContext) => Promise<Response> | Response };

async function send(api: Api, path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await api.request(path, init, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

function formOf(key: string, payload: unknown, method: "POST" | "PUT"): RequestInit {
  const fd = new FormData();
  fd.set(key, JSON.stringify(payload));
  return { method, body: fd };
}

async function resetBase() {
  for (const t of [
    schema.salesInvoiceItems,
    schema.salesInvoices,
    schema.salesOrderItems,
    schema.salesOrders,
    schema.purchaseRecognitionItems,
    schema.purchaseRecognitions,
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
  await db.insert(schema.users).values({ id: "user-001", employeeNumber: "EMP001", email: "t@example.com", name: "テスト", createdAt: now, updatedAt: now });
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", ...audit });
  await db.insert(schema.departments).values({ surrogateId: "dept-a", id: "D001", name: "資材部", validFrom: now, ...audit });
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
}

// 別々の品目(品目ごとに ID と名前が違う)
function makeItems(n: number, qty: number, extra: Record<string, unknown> = {}) {
  return Array.from({ length: n }, (_, i) => ({
    itemId: `ITM-${String(i + 1).padStart(3, "0")}`,
    itemName: `品目${i + 1}`,
    quantity: qty,
    unitPrice: 100,
    costPrice: 50,
    unitCode: "PCS",
    estimatedUnitPrice: 100,
    ...extra,
  }));
}

const salesOrdersApi = asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES);
const salesInvoicesApi = asUserWithScreenPermissions(salesInvoicesRouter, SALES_SCREEN_RESOURCES);
const purchaseOrdersApi = asUserWithScreenPermissions(purchaseOrdersRouter, PURCHASE_SCREEN_RESOURCES);
const requisitionsApi = asUserWithScreenPermissions(purchaseRequisitionsRouter, PURCHASE_SCREEN_RESOURCES);
const recognitionsApi = asUserWithScreenPermissions(purchaseRecognitionsRouter, PURCHASE_SCREEN_RESOURCES);

type Row = { id: string; itemId: string; quantity: number };
type Progress = { sourceOrderItemId?: string; salesOrderItemId?: string; invoicedQuantity?: number; recognizedQuantity?: number; remainingQuantity: number; basisQuantity: number };

async function detailItems(api: Api, path: string): Promise<Row[]> {
  const res = await send(api, path);
  expect(res.status, `詳細 ${path}`).toBe(200);
  return ((await res.json()) as { items: Row[] }).items;
}

async function progressOf(api: Api, path: string): Promise<Progress[]> {
  const res = await send(api, path);
  expect(res.status, `進捗 ${path}`).toBe(200);
  return (await res.json()) as Progress[];
}

// 各it が前の it の結果を使う(前が失敗したら後ろは前提なしで失敗する)
const st: Record<string, { soId?: string; soItems?: Row[]; siId?: string; poId?: string; poItems?: Row[]; prId?: string; reqId?: string }> = {};

// 進捗に数えるのは承認済み(APPROVED)の伝票だけ。承認機能 OFF の時は「承認を申請」が直接確定する
// (残数量の検証つき)。下書きの間は進捗に数えない。
for (const n of [5, 120]) {
  describe(`引き継ぎ${n}行`, () => {
    const p = `H${n}`;
    beforeAll(async () => {
      await resetBase();
      st[p] = {};
    });

    it(`受注${n}行(数量2)を登録 → 明細IDを取得`, async () => {
      const res = await send(salesOrdersApi, "/register", formOf("orderData", { id: `${p}-SO`, partnerId: "P-1", orderDate: "2026-12-01", items: makeItems(n, 2) }, "POST"));
      expect(res.status, await res.clone().text()).toBe(200);
      st[p].soId = `${p}-SO`;
      st[p].soItems = await detailItems(salesOrdersApi, `/${st[p].soId}`);
      expect(st[p].soItems).toHaveLength(n);
    });

    it(`受注${n}行から売上${n}行(sourceOrderItemId つき・数量1・下書き)を登録 → 進捗は売上済0・残2(下書きは数えない)`, async () => {
      const items = st[p].soItems!.map((it) => ({ itemId: it.itemId, itemName: it.itemId, quantity: 1, unitPrice: 100, unitCode: "PCS", sourceOrderItemId: it.id }));
      const res = await send(salesInvoicesApi, "/register", formOf("invoiceData", { id: `${p}-SI`, partnerId: "P-1", invoiceDate: "2026-12-02", documentType: "SALE", salesOrderId: st[p].soId, items }, "POST"));
      expect(res.status, await res.clone().text()).toBe(200);
      st[p].siId = `${p}-SI`;
      const progress = await progressOf(salesInvoicesApi, `/order-progress/${st[p].soId}`);
      expect(progress).toHaveLength(n);
      expect(progress.every((r) => r.basisQuantity === 2 && r.invoicedQuantity === 0 && r.remainingQuantity === 2)).toBe(true);
    });

    it(`下書きの売上${n}行を更新(日付変更)→ 明細は${n}行のまま・進捗は変わらない`, async () => {
      const items = st[p].soItems!.map((it) => ({ itemId: it.itemId, itemName: it.itemId, quantity: 1, unitPrice: 100, unitCode: "PCS", sourceOrderItemId: it.id }));
      const res = await send(salesInvoicesApi, `/${st[p].siId}`, formOf("invoiceData", { partnerId: "P-1", invoiceDate: "2026-12-03", documentType: "SALE", salesOrderId: st[p].soId, items }, "PUT"));
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await detailItems(salesInvoicesApi, `/${st[p].siId}`)).toHaveLength(n);
      const progress = await progressOf(salesInvoicesApi, `/order-progress/${st[p].soId}`);
      expect(progress.every((r) => r.invoicedQuantity === 0 && r.remainingQuantity === 2)).toBe(true);
    });

    it(`売上${n}行の承認を申請(承認機能OFF=直接確定)→ 売上は承認済み・進捗は売上済1・残1`, async () => {
      const res = await send(salesInvoicesApi, `/${st[p].siId}/submit-for-approval`, { method: "POST" });
      expect(res.status, await res.clone().text()).toBe(200);
      const progress = await progressOf(salesInvoicesApi, `/order-progress/${st[p].soId}`);
      expect(progress.every((r) => r.invoicedQuantity === 1 && r.remainingQuantity === 1)).toBe(true);
    });

    it(`残数量(1)を超える売上(数量2)の登録 → 400(残数量の超過)・進捗は変わらない`, async () => {
      const items = st[p].soItems!.map((it) => ({ itemId: it.itemId, itemName: it.itemId, quantity: 2, unitPrice: 100, unitCode: "PCS", sourceOrderItemId: it.id }));
      const reg = await send(salesInvoicesApi, "/register", formOf("invoiceData", { id: `${p}-SI-OVER`, partnerId: "P-1", invoiceDate: "2026-12-04", documentType: "SALE", salesOrderId: st[p].soId, items }, "POST"));
      expect(reg.status, await reg.clone().text()).toBe(400);
      const progress = await progressOf(salesInvoicesApi, `/order-progress/${st[p].soId}`);
      expect(progress.every((r) => r.invoicedQuantity === 1 && r.remainingQuantity === 1)).toBe(true);
    });

    it(`承認済みの売上${n}行は直接削除できない(400)・進捗は変わらない`, async () => {
      const res = await send(salesInvoicesApi, `/${st[p].siId}`, { method: "DELETE" });
      expect(res.status, await res.clone().text()).toBe(400);
      const progress = await progressOf(salesInvoicesApi, `/order-progress/${st[p].soId}`);
      expect(progress.every((r) => r.invoicedQuantity === 1)).toBe(true);
    });

    it(`発注${n}行(数量2)を登録 → 明細IDを取得`, async () => {
      const res = await send(purchaseOrdersApi, "/register", formOf("orderData", { id: `${p}-PO`, partnerId: "P-1", orderDate: "2026-12-01", items: makeItems(n, 2) }, "POST"));
      expect(res.status, await res.clone().text()).toBe(200);
      st[p].poId = `${p}-PO`;
      st[p].poItems = await detailItems(purchaseOrdersApi, `/${st[p].poId}`);
      expect(st[p].poItems).toHaveLength(n);
    });

    it(`発注${n}行から仕入${n}行(sourceOrderItemId つき・数量1・下書き)を登録 → 進捗は計上0・残2`, async () => {
      const items = st[p].poItems!.map((it) => ({ itemId: it.itemId, itemName: it.itemId, quantity: 1, unitPrice: 100, unitCode: "PCS", sourceOrderItemId: it.id }));
      const res = await send(recognitionsApi, "/register", formOf("recognitionData", { id: `${p}-PRC`, partnerId: "P-1", recognitionDate: "2026-12-02", orderId: st[p].poId, items }, "POST"));
      expect(res.status, await res.clone().text()).toBe(200);
      st[p].prId = `${p}-PRC`;
      const progress = await progressOf(recognitionsApi, `/order-progress/${st[p].poId}`);
      expect(progress).toHaveLength(n);
      expect(progress.every((r) => r.basisQuantity === 2 && r.recognizedQuantity === 0 && r.remainingQuantity === 2)).toBe(true);
    });

    it(`仕入${n}行を更新(下書き・日付変更)→ 明細は${n}行のまま`, async () => {
      const items = st[p].poItems!.map((it) => ({ itemId: it.itemId, itemName: it.itemId, quantity: 1, unitPrice: 100, unitCode: "PCS", sourceOrderItemId: it.id }));
      const res = await send(recognitionsApi, `/${st[p].prId}`, formOf("recognitionData", { partnerId: "P-1", recognitionDate: "2026-12-03", orderId: st[p].poId, items }, "PUT"));
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await detailItems(recognitionsApi, `/${st[p].prId}`)).toHaveLength(n);
    });

    it(`仕入${n}行の承認を申請 → 進捗は計上1・残1`, async () => {
      const res = await send(recognitionsApi, `/${st[p].prId}/submit-for-approval`, { method: "POST" });
      expect(res.status, await res.clone().text()).toBe(200);
      const progress = await progressOf(recognitionsApi, `/order-progress/${st[p].poId}`);
      expect(progress.every((r) => r.recognizedQuantity === 1 && r.remainingQuantity === 1)).toBe(true);
    });

    it(`引き継ぎ付きの売上の下書き${n}行(残数量1)を登録 → 削除 → 進捗は変わらない(承認済み1・残1)`, async () => {
      const items = st[p].soItems!.map((it) => ({ itemId: it.itemId, itemName: it.itemId, quantity: 1, unitPrice: 100, unitCode: "PCS", sourceOrderItemId: it.id }));
      const reg = await send(salesInvoicesApi, "/register", formOf("invoiceData", { id: `${p}-SI-DRAFT`, partnerId: "P-1", invoiceDate: "2026-12-05", documentType: "SALE", salesOrderId: st[p].soId, items }, "POST"));
      expect(reg.status, await reg.clone().text()).toBe(200);
      const del = await send(salesInvoicesApi, `/${p}-SI-DRAFT`, { method: "DELETE" });
      expect(del.status, await del.clone().text()).toBe(200);
      const progress = await progressOf(salesInvoicesApi, `/order-progress/${st[p].soId}`);
      expect(progress.every((r) => r.invoicedQuantity === 1 && r.remainingQuantity === 1)).toBe(true);
    });

    it(`引き継ぎ付きの仕入の下書き${n}行を登録 → 削除 → 進捗は変わらない(計上1・残1)`, async () => {
      const items = st[p].poItems!.map((it) => ({ itemId: it.itemId, itemName: it.itemId, quantity: 1, unitPrice: 100, unitCode: "PCS", sourceOrderItemId: it.id }));
      const reg = await send(recognitionsApi, "/register", formOf("recognitionData", { id: `${p}-PRC-DRAFT`, partnerId: "P-1", recognitionDate: "2026-12-05", orderId: st[p].poId, items }, "POST"));
      expect(reg.status, await reg.clone().text()).toBe(200);
      const del = await send(recognitionsApi, `/${p}-PRC-DRAFT`, { method: "DELETE" });
      expect(del.status, await del.clone().text()).toBe(200);
      const progress = await progressOf(recognitionsApi, `/order-progress/${st[p].poId}`);
      expect(progress.every((r) => r.recognizedQuantity === 1 && r.remainingQuantity === 1)).toBe(true);
    });

    it(`購買申請${n}行を登録 → 発注${n}行(purchaseRequestItemId つき)を登録 → 発注明細は${n}行`, async () => {
      const reqRes = await send(requisitionsApi, "/register", formOf("requisitionData", { id: `${p}-PR`, title: `調査${p}`, partnerId: "P-1", departmentSurrogateId: "dept-a", requestType: "ONE_TIME", items: makeItems(n, 1) }, "POST"));
      expect(reqRes.status, await reqRes.clone().text()).toBe(200);
      st[p].reqId = `${p}-PR`;
      const reqItemRows = await detailItems(requisitionsApi, `/${st[p].reqId}`);
      expect(reqItemRows).toHaveLength(n);
      const items = reqItemRows.map((it) => ({ itemId: it.itemId, itemName: it.itemId, quantity: 1, unitPrice: 100, unitCode: "PCS", purchaseRequestItemId: it.id }));
      const res = await send(purchaseOrdersApi, "/register", formOf("orderData", { id: `${p}-PO2`, partnerId: "P-1", orderDate: "2026-12-02", items }, "POST"));
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await detailItems(purchaseOrdersApi, `/${p}-PO2`)).toHaveLength(n);
    });
  });
}
