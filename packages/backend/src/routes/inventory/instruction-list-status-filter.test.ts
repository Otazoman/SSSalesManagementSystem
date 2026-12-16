import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { shipmentInstructionsRouter } from "./shipment-instructions/index";
import { receiptInstructionsRouter } from "./receipt-instructions/index";

// BUG-165: 出庫・入庫の指示の一覧で、status をカンマ区切りで複数指定できること(2つの一覧 API)。
// 未指定・all は絞らない(all がほかの値と並んでいても絞らない)。1つだけの指定は従来どおり。
// 複数の指定は、指定した状態の指示だけを返し、総件数(pagination.total)も同じ条件で数えること。

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };

// 状態ごとに1件ずつ。ID の末尾で状態が分かるようにする
const STATUSES = [
  { suffix: "UNA", status: "UNAPPROVED" },
  { suffix: "APP", status: "APPROVED" },
  { suffix: "PAR", status: "PARTIALLY_FULFILLED" },
  { suffix: "FUL", status: "FULFILLED" },
  { suffix: "CAN", status: "CANCELED" },
] as const;

const entities = [
  {
    name: "GET /api/shipment-instructions(出荷指示)",
    api: asUserWithScreenPermissions(shipmentInstructionsRouter, INVENTORY_SCREEN_RESOURCES),
    prefix: "SHI-",
    insert: async (id: string, status: string) => {
      await db.insert(schema.itemShipmentInstructions).values({
        id,
        partnerId: "P-1",
        warehouseId: "WH-1",
        instructedShipDate: new Date(Date.UTC(2026, 5, 1)),
        status,
        salesOrderId: null,
        ...audit,
      });
    },
  },
  {
    name: "GET /api/receipt-instructions(入荷指示)",
    api: asUserWithScreenPermissions(receiptInstructionsRouter, INVENTORY_SCREEN_RESOURCES),
    prefix: "RI-",
    insert: async (id: string, status: string) => {
      await db.insert(schema.itemReceiptInstructions).values({
        id,
        partnerId: "P-1",
        warehouseId: "WH-1",
        instructedReceiveDate: new Date(Date.UTC(2026, 5, 1)),
        status,
        orderId: null,
        ...audit,
      });
    },
  },
];

type Api = { request(input: string, init?: RequestInit, e?: unknown, ctx?: ExecutionContext): Promise<Response> };

// status の値は手で組む(空・空白の部分を含むため URLSearchParams を使わない)
async function listPage(api: Api, rawQuery: string) {
  const ctx = createExecutionContext();
  const res = await api.request(`/?page=1&limit=20${rawQuery}`, {}, env, ctx);
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(200);
  return (await res.json()) as {
    data: Array<{ id: string; status: string }>;
    pagination: { total: number; totalPages: number };
  };
}

const statusParam = (value: string) => `&status=${encodeURIComponent(value)}`;
const statusesOf = (body: { data: Array<{ status: string }> }) => body.data.map((r) => r.status).sort();
const idsOf = (body: { data: Array<{ id: string }> }) => body.data.map((r) => r.id).sort();

for (const e of entities) {
  describe(e.name, () => {
    beforeEach(async () => {
      await db.delete(schema.itemReceiptInstructions);
      await db.delete(schema.itemShipmentInstructions);
      await db.delete(schema.partners);
      await db.insert(schema.partners).values({ id: "P-1", name: "取引先A", creditLimit: 0, ...audit });
      for (const s of STATUSES) await e.insert(`${e.prefix}${s.suffix}`, s.status);
    });

    const allIds = STATUSES.map((s) => `${e.prefix}${s.suffix}`).sort();
    const usableIds = [`${e.prefix}APP`, `${e.prefix}PAR`].sort();

    it("status を指定しない時は全状態の指示を返す(従来どおり)", async () => {
      const body = await listPage(e.api, "");
      expect(idsOf(body)).toEqual(allIds);
      expect(body.pagination.total).toBe(STATUSES.length);
    });

    it("status が空の時は絞らない", async () => {
      const body = await listPage(e.api, statusParam(""));
      expect(idsOf(body)).toEqual(allIds);
    });

    it("status=all は絞らない", async () => {
      const body = await listPage(e.api, statusParam("all"));
      expect(idsOf(body)).toEqual(allIds);
    });

    it("all がほかの値と並んでいる時も絞らない", async () => {
      const body = await listPage(e.api, statusParam("all,APPROVED"));
      expect(idsOf(body)).toEqual(allIds);
    });

    it("1つだけ指定した時は、その状態の指示だけを返す", async () => {
      const body = await listPage(e.api, statusParam("APPROVED"));
      expect(idsOf(body)).toEqual([`${e.prefix}APP`]);
      expect(statusesOf(body)).toEqual(["APPROVED"]);
      expect(body.pagination.total).toBe(1);
    });

    it("2つ指定した時は、使える2つの状態の指示だけを返し、総件数も同じ条件で数える", async () => {
      const body = await listPage(e.api, statusParam("APPROVED,PARTIALLY_FULFILLED"));
      expect(idsOf(body)).toEqual(usableIds);
      expect(statusesOf(body)).toEqual(["APPROVED", "PARTIALLY_FULFILLED"]);
      expect(body.pagination.total).toBe(2);
    });

    it("総件数は絞り込んだ後の件数で、ページ数もそれに従う", async () => {
      const res = await e.api.request(
        `/?page=1&limit=1${statusParam("APPROVED,PARTIALLY_FULFILLED")}`,
        {},
        env,
        createExecutionContext(),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: unknown[]; pagination: { total: number; totalPages: number } };
      expect(body.data).toHaveLength(1);
      expect(body.pagination.total).toBe(2);
      expect(body.pagination.totalPages).toBe(2);
    });

    it("3つ以上の指定も、指定した状態だけを返す", async () => {
      const body = await listPage(e.api, statusParam("UNAPPROVED,FULFILLED,CANCELED"));
      expect(idsOf(body)).toEqual(
        [`${e.prefix}UNA`, `${e.prefix}FUL`, `${e.prefix}CAN`].sort(),
      );
    });

    it("空白と空の部分(前後の空白・連続のカンマ)は無視する", async () => {
      const body = await listPage(e.api, statusParam(" APPROVED , ,PARTIALLY_FULFILLED, "));
      expect(idsOf(body)).toEqual(usableIds);
      expect(body.pagination.total).toBe(2);
    });

    it("カンマだけの指定は絞らない", async () => {
      const body = await listPage(e.api, statusParam(" , ,"));
      expect(idsOf(body)).toEqual(allIds);
    });

    it("どの状態にも当たらない指定は0件", async () => {
      const body = await listPage(e.api, statusParam("DRAFT,NOPE"));
      expect(body.data).toEqual([]);
      expect(body.pagination.total).toBe(0);
    });
  });
}
