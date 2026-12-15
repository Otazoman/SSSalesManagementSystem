// BUG-164: 明細が100行を超える伝票(D1 の1クエリのバインド変数の上限100)の確認。
// 明細5行と120行で、登録・詳細・更新(明細ID維持・総入替)・進捗・削除が成功し、結果が正しいことを確かめる。
import { describe, it, expect, beforeAll } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES, PURCHASE_SCREEN_RESOURCES } from "../../test/support/screen-permission";
import { quotesRouter } from "./sales/quotes/index";
import { salesOrdersRouter } from "./sales/orders/index";
import { salesInvoicesRouter } from "./sales/invoices/index";
import { purchaseOrdersRouter } from "./purchase/orders/index";
import { purchaseRequisitionsRouter } from "./purchase/requisitions/index";
import { purchaseRecognitionsRouter } from "./purchase/recognitions/index";

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };

type Api = { request: (input: string, init?: RequestInit, e?: unknown, ctx?: ExecutionContext) => Promise<Response> | Response };

async function send(api: Api, path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await api.request(path, init, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

function makeItems(n: number, prefix = "ITM") {
  return Array.from({ length: n }, (_, i) => ({
    itemId: `${prefix}-${String(i + 1).padStart(3, "0")}`,
    itemName: `品目${i + 1}`,
    quantity: 1,
    unitPrice: 100,
    costPrice: 50,
    unitCode: "PCS",
  }));
}

function formOf(key: string, payload: unknown, method: "POST" | "PUT"): RequestInit {
  const fd = new FormData();
  fd.set(key, JSON.stringify(payload));
  return { method, body: fd };
}

async function seedBase() {
  for (const t of [
    schema.quoteItems,
    schema.quoteAttachments,
    schema.salesOrderItems,
    schema.salesOrders,
    schema.salesInvoiceItems,
    schema.salesInvoices,
    schema.purchaseRequestItems,
    schema.purchaseRequests,
    schema.orderItems,
    schema.orders,
    schema.purchaseRecognitionItems,
    schema.purchaseRecognitions,
    schema.quotes,
    schema.departments,
    schema.partners,
    schema.users,
  ] as const) {
    await db.delete(t);
  }
  await db.insert(schema.users).values({ id: "user-001", employeeNumber: "EMP001", email: "t@example.com", name: "テスト", createdAt: now, updatedAt: now });
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", ...audit });
  await db.insert(schema.departments).values({ surrogateId: "dept-a", id: "D001", name: "資材部", validFrom: now, ...audit });
}

const quotesApi = asUserWithScreenPermissions(quotesRouter, SALES_SCREEN_RESOURCES);
const salesOrdersApi = asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES);
const salesInvoicesApi = asUserWithScreenPermissions(salesInvoicesRouter, SALES_SCREEN_RESOURCES);
const purchaseOrdersApi = asUserWithScreenPermissions(purchaseOrdersRouter, PURCHASE_SCREEN_RESOURCES);
const requisitionsApi = asUserWithScreenPermissions(purchaseRequisitionsRouter, PURCHASE_SCREEN_RESOURCES);
const recognitionsApi = asUserWithScreenPermissions(purchaseRecognitionsRouter, PURCHASE_SCREEN_RESOURCES);

type DocCfg = {
  doc: string;
  api: Api;
  key: string;
  prefix: string;
  header: (day: string) => Record<string, unknown>;
  // 登録後に呼ぶ進捗系の API(id は登録した伝票の番号)
  progress?: Array<{ api?: Api; path: (id: string) => string; check?: (row: Record<string, unknown>) => boolean }>;
  // 明細に追加で必要な項目(購買申請は estimatedUnitPrice が必須)
  itemExtra?: Record<string, unknown>;
  // 日付の項目名(詳細の応答で確かめる)
  dateKey?: string;
};

const docs: DocCfg[] = [
  {
    doc: "見積",
    api: quotesApi,
    key: "quoteData",
    prefix: "QT",
    header: (d) => ({ partnerId: "P-1", quoteDate: d }),
    dateKey: "quoteDate",
    // 見積明細の数量(1)・受注済(0)・残数量(1)。受注はまだ無いので受注済は0
    progress: [{ api: salesOrdersApi, path: (id) => `/quote-progress/${id}`, check: (r) => r.quantity === 1 && r.orderedQuantity === 0 && r.remainingQuantity === 1 }],
  },
  {
    doc: "受注",
    api: salesOrdersApi,
    key: "orderData",
    prefix: "SO",
    header: (d) => ({ partnerId: "P-1", orderDate: d }),
    dateKey: "orderDate",
    // 受注明細の数量(1)・出荷済(0)・残数量(1)
    progress: [{ path: (id) => `/${id}/shipment-progress`, check: (r) => r.quantity === 1 && r.shippedQuantity === 0 && r.remainingQuantity === 1 }],
  },
  {
    doc: "売上",
    api: salesInvoicesApi,
    key: "invoiceData",
    prefix: "SI",
    header: (d) => ({ partnerId: "P-1", invoiceDate: d, documentType: "SALE" }),
    dateKey: "invoiceDate",
  },
  {
    doc: "発注",
    api: purchaseOrdersApi,
    key: "orderData",
    prefix: "PO",
    header: (d) => ({ partnerId: "P-1", orderDate: d }),
    dateKey: "orderDate",
    // 発注明細の数量(1)・入庫済(0)・残数量(1)
    progress: [{ path: (id) => `/${id}/receipt-progress`, check: (r) => r.quantity === 1 && r.receivedQuantity === 0 && r.remainingQuantity === 1 }],
  },
  {
    doc: "購買申請",
    api: requisitionsApi,
    key: "requisitionData",
    prefix: "PR",
    header: (d) => ({ title: `調査用${d}`, partnerId: "P-1", departmentSurrogateId: "dept-a", requestType: "ONE_TIME" }),
    itemExtra: { estimatedUnitPrice: 100 },
    dateKey: "title",
  },
  {
    doc: "仕入計上",
    api: recognitionsApi,
    key: "recognitionData",
    prefix: "PRC",
    header: (d) => ({ partnerId: "P-1", recognitionDate: d }),
    dateKey: "recognitionDate",
  },
];

type Item = { id: string; itemId: string; quantity: number; unitPrice: number };

async function getDetail(cfg: DocCfg, id: string) {
  const res = await send(cfg.api, `/${id}`);
  expect(res.status, `${cfg.doc} 詳細 ${id}`).toBe(200);
  return (await res.json()) as Record<string, unknown> & { items: Item[] };
}

for (const cfg of docs) {
  describe(`明細120行の${cfg.doc}`, () => {
    beforeAll(async () => {
      await seedBase();
    });

    for (const n of [5, 120]) {
      it(`${n}行: 登録 → 詳細 → 更新(明細ID維持) → 更新(総入替) → 進捗 → 削除`, async () => {
        const id = `${cfg.prefix}-N${n}`;
        const items = makeItems(n).map((it) => ({ ...it, ...cfg.itemExtra }));

        const reg = await send(cfg.api, "/register", formOf(cfg.key, { id, ...cfg.header("2026-12-01"), items }, "POST"));
        expect(reg.status, `${cfg.doc} 登録`).toBe(200);

        const before = await getDetail(cfg, id);
        expect(before.items).toHaveLength(n);
        const oldIds = new Set(before.items.map((it) => it.id));

        // 明細ID維持: 日付を変え、明細は同じ ID のまま数量・単価を変えずに送る
        const keep = before.items.map((it) => ({ id: it.id, itemId: it.itemId, itemName: "改", quantity: it.quantity, unitPrice: it.unitPrice, unitCode: "PCS", ...cfg.itemExtra }));
        const upd1 = await send(cfg.api, `/${id}`, formOf(cfg.key, { ...cfg.header("2026-12-02"), items: keep }, "PUT"));
        expect(upd1.status, `${cfg.doc} 更新(明細ID維持)`).toBe(200);
        const afterKeep = await getDetail(cfg, id);
        expect(afterKeep[cfg.dateKey ?? "orderDate"]).toEqual(expect.stringContaining(cfg.dateKey === "title" ? "調査用2026-12-02" : "2026-12-02"));
        expect(afterKeep.items).toHaveLength(n);
        expect(afterKeep.items.map((it) => it.itemId).sort()).toEqual(before.items.map((it) => it.itemId).sort());

        // 総入替: 旧明細を全て消して新しい n 行を入れる
        const upd2 = await send(cfg.api, `/${id}`, formOf(cfg.key, { ...cfg.header("2026-12-03"), items: makeItems(n, "NEW").map((it) => ({ ...it, ...cfg.itemExtra })) }, "PUT"));
        expect(upd2.status, `${cfg.doc} 更新(総入替)`).toBe(200);
        const afterReplace = await getDetail(cfg, id);
        expect(afterReplace.items).toHaveLength(n);
        expect(afterReplace.items.some((it) => oldIds.has(it.id))).toBe(false);
        expect(afterReplace.items.every((it) => it.itemId.startsWith("NEW-"))).toBe(true);

        for (const p of cfg.progress ?? []) {
          const res = await send(p.api ?? cfg.api, p.path(id));
          expect(res.status, `${cfg.doc} 進捗`).toBe(200);
          const body = (await res.json()) as unknown;
          if (Array.isArray(body)) {
            expect(body).toHaveLength(n);
            // 数量の確認: 行ごとの数量・済数量・残数量(件数だけでなく中身も見る)
            if (p.check) expect(body.every((r) => p.check!(r as Record<string, unknown>))).toBe(true);
          }
        }

        const del = await send(cfg.api, `/${id}`, { method: "DELETE" });
        expect(del.status, `${cfg.doc} 削除`).toBe(200);
        const gone = await send(cfg.api, `/${id}`);
        expect(gone.status).toBe(404);
      });
    }
  });
}
