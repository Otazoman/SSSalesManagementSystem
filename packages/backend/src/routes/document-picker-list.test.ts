import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema";
import {
  asUserWithScreenPermissions,
  SALES_SCREEN_RESOURCES,
  PURCHASE_SCREEN_RESOURCES,
  INVENTORY_SCREEN_RESOURCES,
} from "../../test/support/screen-permission";
import { quotesRouter } from "./sales/quotes/index";
import { salesOrdersRouter } from "./sales/orders/index";
import { salesInvoicesRouter } from "./sales/invoices/index";
import { purchaseRequisitionsRouter } from "./purchase/requisitions/index";
import { purchaseOrdersRouter } from "./purchase/orders/index";
import { purchaseRecognitionsRouter } from "./purchase/recognitions/index";
import { shipmentInstructionsRouter } from "./inventory/shipment-instructions/index";
import { receiptInstructionsRouter } from "./inventory/receipt-instructions/index";
import { stockReceiptsRouter } from "./inventory/receipts/index";

// BUG-162: 伝票を一覧から選ぶ画面の検索条件(keyword)と並び順・ページを、9つの一覧 API で確かめる。
// 番号(id)または件名(title)、件名の無い指示・入庫は番号または元の受注番号・発注番号(OR)で当たり、
// 他の条件(状態など)とは AND になること。並び順は「日付の新しい順→番号の降順」で、2ページ目の重なり・抜けが無いこと。

const db = drizzle(env.DB, { schema });
const now = new Date();
const TOTAL = 25;
const pad = (i: number) => String(i).padStart(2, "0");
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };

type Doc = { i: number; id: string; title: string; other: string | null; status: string; date: Date };

// 2件ずつ同じ日付にする(日付が同じ時に番号の降順で並ぶことを確かめるため)
const dateOf = (i: number) => new Date(Date.UTC(2026, 5, 1) + Math.floor(i / 2) * 86400000);
const baseDocs = Array.from({ length: TOTAL }, (_, k) => {
  const i = k + 1;
  return {
    i,
    title: i === 3 ? "春の見積" : i === 7 ? "夏の見積" : i === 12 ? "春の追加分" : `通常${pad(i)}`,
    // 元の受注番号・発注番号(偶数の伝票だけ持つ)
    other: i % 2 === 0 ? `SRC-${pad(i)}` : null,
    status: i === 3 ? "DRAFT" : "APPROVED",
    date: dateOf(i),
  };
});

type Api = { request(input: string, init?: RequestInit, e?: unknown, ctx?: ExecutionContext): Promise<Response> };

type Entity = {
  name: string;
  api: Api;
  prefix: string;
  sortBy: string;
  hasTitle: boolean;
  hasOther: boolean;
  insert: (doc: Doc) => Promise<void>;
  insertParent?: (other: string, date: Date) => Promise<void>;
};

const docsOf = (e: Entity): Doc[] => baseDocs.map((d) => ({ ...d, id: `${e.prefix}${pad(d.i)}` }));

async function clearAll() {
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.itemReceiptInstructions);
  await db.delete(schema.itemShipmentInstructions);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrders);
  await db.delete(schema.quotes);
  await db.delete(schema.orders);
  await db.delete(schema.purchaseRequests);
  await db.delete(schema.departments);
  await db.delete(schema.partners);
}

async function seedCommon() {
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先A", creditLimit: 0, ...audit });
  await db.insert(schema.departments).values({
    surrogateId: "dept-a",
    id: "D001",
    name: "資材部",
    validFrom: now,
    ...audit,
  });
}

const salesOrderParent = async (id: string, date: Date) => {
  await db.insert(schema.salesOrders).values({ id, title: null, partnerId: "P-1", orderDate: date, status: "APPROVED", totalAmount: 0, taxAmount: 0, ...audit });
};
const purchaseOrderParent = async (id: string, date: Date) => {
  await db.insert(schema.orders).values({ id, partnerId: "P-1", orderDate: date, status: "APPROVED", totalAmount: 0, taxAmount: 0, ...audit });
};

const entities: Entity[] = [
  {
    name: "GET /api/quotes(見積)",
    api: asUserWithScreenPermissions(quotesRouter, SALES_SCREEN_RESOURCES),
    prefix: "Q-",
    sortBy: "quoteDate,id",
    hasTitle: true,
    hasOther: false,
    insert: async (d) => {
      await db.insert(schema.quotes).values({ id: d.id, title: d.title, partnerId: "P-1", quoteDate: d.date, status: d.status, totalAmount: 1000, taxAmount: 100, ...audit });
    },
  },
  {
    name: "GET /api/sales-orders(受注)",
    api: asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES),
    prefix: "SO-",
    sortBy: "orderDate,id",
    hasTitle: true,
    hasOther: false,
    insert: async (d) => {
      await db.insert(schema.salesOrders).values({ id: d.id, title: d.title, partnerId: "P-1", orderDate: d.date, status: d.status, totalAmount: 1000, taxAmount: 100, ...audit });
    },
  },
  {
    name: "GET /api/sales-invoices(売上)",
    api: asUserWithScreenPermissions(salesInvoicesRouter, SALES_SCREEN_RESOURCES),
    prefix: "SI-",
    sortBy: "invoiceDate,id",
    hasTitle: true,
    hasOther: false,
    insert: async (d) => {
      await db.insert(schema.salesInvoices).values({ id: d.id, title: d.title, partnerId: "P-1", invoiceDate: d.date, status: d.status, documentType: "SALE", totalAmount: 1000, taxAmount: 100, billingStatus: "UNBILLED", ...audit });
    },
  },
  {
    name: "GET /api/purchase-requisitions(購買申請)",
    api: asUserWithScreenPermissions(purchaseRequisitionsRouter, PURCHASE_SCREEN_RESOURCES),
    prefix: "PR-",
    // 購買申請には日付の列が無いため、一覧の日付(作成日時)で並べる
    sortBy: "createdAt,id",
    hasTitle: true,
    hasOther: false,
    insert: async (d) => {
      await db.insert(schema.purchaseRequests).values({
        id: d.id,
        title: d.title,
        departmentSurrogateId: "dept-a",
        applicantId: "user-001",
        requestType: "CONSUMABLE",
        status: d.status,
        totalAmount: 1000,
        taxAmount: 100,
        partnerId: "P-1",
        createdBy: "user-001",
        createdAt: d.date,
        updatedBy: "user-001",
        updatedAt: d.date,
      });
    },
  },
  {
    name: "GET /api/purchase-orders(発注)",
    api: asUserWithScreenPermissions(purchaseOrdersRouter, PURCHASE_SCREEN_RESOURCES),
    prefix: "PO-",
    sortBy: "orderDate,id",
    hasTitle: true,
    hasOther: false,
    insert: async (d) => {
      await db.insert(schema.orders).values({ id: d.id, title: d.title, partnerId: "P-1", orderDate: d.date, status: d.status, totalAmount: 1000, taxAmount: 100, ...audit });
    },
  },
  {
    name: "GET /api/purchase-recognitions(仕入)",
    api: asUserWithScreenPermissions(purchaseRecognitionsRouter, PURCHASE_SCREEN_RESOURCES),
    prefix: "PRC-",
    sortBy: "recognitionDate,id",
    hasTitle: true,
    hasOther: false,
    insert: async (d) => {
      await db.insert(schema.purchaseRecognitions).values({ id: d.id, title: d.title, partnerId: "P-1", recognitionDate: d.date, status: d.status, documentType: "PURCHASE", totalAmount: 1000, taxAmount: 100, ...audit });
    },
  },
  {
    name: "GET /api/shipment-instructions(出荷指示)",
    api: asUserWithScreenPermissions(shipmentInstructionsRouter, INVENTORY_SCREEN_RESOURCES),
    prefix: "SHI-",
    sortBy: "instructedShipDate,id",
    hasTitle: false,
    hasOther: true,
    insert: async (d) => {
      await db.insert(schema.itemShipmentInstructions).values({
        id: d.id,
        partnerId: "P-1",
        warehouseId: "WH-1",
        instructedShipDate: d.date,
        status: d.status,
        salesOrderId: d.other,
        createdBy: "user-001",
        createdAt: d.date,
      });
    },
    insertParent: salesOrderParent,
  },
  {
    name: "GET /api/receipt-instructions(入荷指示)",
    api: asUserWithScreenPermissions(receiptInstructionsRouter, INVENTORY_SCREEN_RESOURCES),
    prefix: "RI-",
    sortBy: "instructedReceiveDate,id",
    hasTitle: false,
    hasOther: true,
    insert: async (d) => {
      await db.insert(schema.itemReceiptInstructions).values({
        id: d.id,
        partnerId: "P-1",
        warehouseId: "WH-1",
        instructedReceiveDate: d.date,
        status: d.status,
        orderId: d.other,
        createdBy: "user-001",
        createdAt: d.date,
      });
    },
    insertParent: purchaseOrderParent,
  },
  {
    name: "GET /api/stock-receipts(入庫)",
    api: asUserWithScreenPermissions(stockReceiptsRouter, INVENTORY_SCREEN_RESOURCES),
    prefix: "RC-",
    sortBy: "receivedDate,id",
    hasTitle: false,
    hasOther: true,
    insert: async (d) => {
      await db.insert(schema.itemReceiptHeaders).values({
        id: d.id,
        partnerId: "P-1",
        orderId: d.other,
        receivedDate: d.date,
        status: d.status,
        createdBy: "user-001",
        createdAt: d.date,
      });
    },
    insertParent: purchaseOrderParent,
  },
];

async function listPage(api: Api, query: Record<string, string>) {
  const ctx = createExecutionContext();
  const res = await api.request(`/?${new URLSearchParams(query).toString()}`, {}, env, ctx);
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(200);
  return (await res.json()) as {
    data: Array<{ id: string }>;
    pagination: { page: number; limit: number; total: number; totalPages: number };
  };
}

const idsOf = (body: { data: Array<{ id: string }> }) => body.data.map((r) => r.id).sort();

for (const e of entities) {
  describe(e.name, () => {
    beforeEach(async () => {
      await clearAll();
      await seedCommon();
      const docs = docsOf(e);
      if (e.hasOther && e.insertParent) {
        for (const d of docs) if (d.other) await e.insertParent(d.other, d.date);
      }
      for (const d of docs) await e.insert(d);
    });

    it("番号(id)の部分一致で当たる", async () => {
      const body = await listPage(e.api, { page: "1", limit: "20", keyword: `${e.prefix}07` });
      expect(idsOf(body)).toEqual([`${e.prefix}07`]);
      expect(body.pagination.total).toBe(1);
    });

    if (e.hasTitle) {
      it("件名(title)の部分一致で当たる", async () => {
        const body = await listPage(e.api, { page: "1", limit: "20", keyword: "春" });
        expect(idsOf(body)).toEqual([`${e.prefix}03`, `${e.prefix}12`].sort());
        expect(body.pagination.total).toBe(2);
      });

      it("件名の一致と状態(他の条件)は AND になる", async () => {
        const draft = await listPage(e.api, { page: "1", limit: "20", keyword: "春", status: "DRAFT" });
        expect(idsOf(draft)).toEqual([`${e.prefix}03`]);
        const approved = await listPage(e.api, { page: "1", limit: "20", keyword: "春", status: "APPROVED" });
        expect(idsOf(approved)).toEqual([`${e.prefix}12`]);
      });
    }

    if (e.hasOther) {
      it("元の受注番号・発注番号の部分一致で当たる", async () => {
        const body = await listPage(e.api, { page: "1", limit: "20", keyword: "SRC-04" });
        expect(idsOf(body)).toEqual([`${e.prefix}04`]);
      });

      it("元の番号の一致と状態(他の条件)は AND になる", async () => {
        const draft = await listPage(e.api, { page: "1", limit: "20", keyword: "SRC-", status: "DRAFT" });
        expect(draft.data).toEqual([]);
        const approved = await listPage(e.api, { page: "1", limit: "20", keyword: "SRC-", status: "APPROVED" });
        expect(approved.pagination.total).toBe(12);
      });
    }

    it("当たらない番号は0件で、総件数も0", async () => {
      const body = await listPage(e.api, { page: "1", limit: "20", keyword: "存在しない番号" });
      expect(body.data).toEqual([]);
      expect(body.pagination.total).toBe(0);
      expect(body.pagination.totalPages).toBe(0);
    });

    it("日付の新しい順→番号の降順で並び、21件目から2ページ目が取れ、重なりと抜けが無い", async () => {
      const expected = docsOf(e)
        .sort((a, b) => {
          if (a.date.getTime() !== b.date.getTime()) return b.date.getTime() - a.date.getTime();
          return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
        })
        .map((d) => d.id);
      const sortQuery = { sortBy: e.sortBy, sortOrder: "desc,desc" };

      const first = await listPage(e.api, { ...sortQuery, page: "1", limit: "20" });
      const second = await listPage(e.api, { ...sortQuery, page: "2", limit: "20" });

      expect(first.data.map((r) => r.id)).toEqual(expected.slice(0, 20));
      expect(second.data.map((r) => r.id)).toEqual(expected.slice(20));
      expect(first.pagination).toMatchObject({ page: 1, limit: 20, total: TOTAL, totalPages: 2 });
      expect(second.pagination).toMatchObject({ page: 2, limit: 20, total: TOTAL, totalPages: 2 });
      const all = [...first.data, ...second.data].map((r) => r.id);
      expect(new Set(all).size).toBe(TOTAL);
    });
  });
}
