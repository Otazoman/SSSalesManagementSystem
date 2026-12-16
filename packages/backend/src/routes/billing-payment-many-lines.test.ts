// BUG-164: 明細・件数が100を超える請求・支払の確認(D1 の1クエリのバインド変数の上限100)。
// 件数5と120で、請求・支払の作成・詳細・削除(作成元の売上・仕入が未請求・未払に戻ること)を確かめる。
// 操作ごとに it を分け、前の操作が失敗しても後ろの操作を試せるようにする。
import { describe, it, expect, beforeAll } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq, sql } from "drizzle-orm";
import * as schema from "../db/schema";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES, PURCHASE_SCREEN_RESOURCES } from "../../test/support/screen-permission";
import { billingRouter } from "./sales/billing/index";
import { paymentRouter } from "./purchase/payment/index";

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

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

// 行数が多いと1文の変数が上限を超えるため、テストの投入も小分けにする
async function insertAll(table: any, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 50) {
    await db.batch(rows.slice(i, i + 50).map((r) => db.insert(table).values(r as any)) as any);
  }
}

async function resetTables() {
  for (const t of [
    schema.paymentReceipts,
    schema.billingItems,
    schema.billingHeaders,
    schema.salesInvoiceItems,
    schema.salesInvoices,
    schema.paymentHeaderItems,
    schema.paymentDisbursements,
    schema.paymentHeaders,
    schema.itemReceiptItems,
    schema.itemReceiptHeaders,
    schema.locations,
    schema.warehouses,
    schema.purchaseRecognitionItems,
    schema.purchaseRecognitions,
    schema.partners,
    schema.users,
  ] as const) {
    await db.delete(t);
  }
  await db.insert(schema.users).values({ id: "user-001", employeeNumber: "EMP001", email: "t@example.com", name: "テスト", createdAt: now, updatedAt: now });
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", ...audit });
  // 検収の明細は勘定科目が必須(NOT NULL)
  await db.insert(schema.accounts).values({ code: "ACC1", name: "商品", status: "active", ...audit }).onConflictDoNothing();
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
}

/** 売上を承認済み・未請求で作る。lines 行の明細つき(品目ごとに別の品目ID) */
async function seedInvoices(prefix: string, n: number, lines = 1) {
  const invoices = Array.from({ length: n }, (_, i) => ({
    id: `${prefix}-SI${String(i + 1).padStart(3, "0")}`,
    partnerId: "P-1",
    invoiceDate: now,
    status: "APPROVED",
    documentType: "SALE",
    totalAmount: 11000 * lines,
    taxAmount: 1000 * lines,
    billingStatus: "UNBILLED",
    ...audit,
  }));
  await insertAll(schema.salesInvoices, invoices);
  const items = invoices.flatMap((inv) =>
    Array.from({ length: lines }, (_, j) => ({
      id: `${inv.id}-L${j + 1}`,
      salesInvoiceId: inv.id,
      itemId: `ITM-${j + 1}`,
      itemName: `品目${j + 1}`,
      quantity: 1,
      unitPrice: 10000,
      amount: 10000,
      sortOrder: j,
    })),
  );
  await insertAll(schema.salesInvoiceItems, items);
  return invoices.map((i) => i.id);
}

/** 仕入計上を承認済み・未払で作る。lines 行の明細つき */
async function seedRecognitions(prefix: string, n: number, lines = 1) {
  const rows = Array.from({ length: n }, (_, i) => ({
    id: `${prefix}-PR${String(i + 1).padStart(3, "0")}`,
    partnerId: "P-1",
    recognitionDate: now,
    status: "APPROVED",
    documentType: "PURCHASE",
    totalAmount: 11000 * lines,
    taxAmount: 1000 * lines,
    paymentStatus: "UNPAID",
    ...audit,
  }));
  await insertAll(schema.purchaseRecognitions, rows);
  const items = rows.flatMap((r) =>
    Array.from({ length: lines }, (_, j) => ({
      id: `${r.id}-L${j + 1}`,
      purchaseRecognitionId: r.id,
      itemId: `ITM-${j + 1}`,
      itemName: `品目${j + 1}`,
      quantity: 1,
      unitPrice: 10000,
      amount: 10000,
      sortOrder: j,
    })),
  );
  await insertAll(schema.purchaseRecognitionItems, items);
  return rows.map((r) => r.id);
}

/** 検収記録(入庫の承認済み)を n 件作る。発注に紐づかない検収なので、支払の時は金額を指定する */
async function seedReceipts(prefix: string, n: number) {
  await db.insert(schema.units).values({ code: "PCS", name: "PCS", ...audit }).onConflictDoNothing();
  await db.insert(schema.items).values({ id: "ITM-001", name: "品目1", baseUnitCode: "PCS", accountCode: "ACC1", ...audit }).onConflictDoNothing();
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...audit }).onConflictDoNothing();
  await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "棚A", ...audit }).onConflictDoNothing();
  const rows = Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i + 1).padStart(3, "0")}`, partnerId: "P-1", receivedDate: now, status: "APPROVED", createdBy: "user-001", createdAt: now }));
  await insertAll(schema.itemReceiptHeaders, rows);
  await insertAll(schema.itemReceiptItems, rows.map((r) => ({ id: `${r.id}-ITEM`, receiptHeaderId: r.id, orderItemId: null, itemId: "ITM-001", warehouseId: "WH1", locationId: "LOC1", receivedQuantity: 1, accountCode: "ACC1" })));
  return rows.map((r) => r.id);
}

const billingApi = asUserWithScreenPermissions(billingRouter, SALES_SCREEN_RESOURCES);
const paymentApi = asUserWithScreenPermissions(paymentRouter, PURCHASE_SCREEN_RESOURCES);

async function invoiceStatuses(ids: string[]) {
  const rows = await db.select({ id: schema.salesInvoices.id, billingStatus: schema.salesInvoices.billingStatus }).from(schema.salesInvoices);
  return rows.filter((r) => ids.includes(r.id));
}

async function recognitionStatuses(ids: string[]) {
  const rows = await db.select({ id: schema.purchaseRecognitions.id, paymentStatus: schema.purchaseRecognitions.paymentStatus }).from(schema.purchaseRecognitions);
  return rows.filter((r) => ids.includes(r.id));
}

const PERIOD = { billingDate: "2026-12-31", periodStart: "2026-12-01", periodEnd: "2026-12-31" };

// 状態を次の it へ渡す(前の it が失敗していたら後ろは前提なしで失敗する)
const state: { billingId?: string; paymentId?: string } = {};

for (const n of [5, 120]) {
  describe(`請求: 売上${n}件をまとめる`, () => {
    beforeAll(async () => {
      await resetTables();
      state.billingId = undefined;
    });

    it(`${n}件の売上を PERIODIC で請求に作成 → 売上は請求済み(BILLED)になり件数・金額が合う`, async () => {
      const ids = await seedInvoices(`B${n}`, n);
      const res = await send(billingApi, "/register", json("POST", { partnerId: "P-1", mode: "PERIODIC", ...PERIOD, salesInvoiceIds: ids }));
      expect(res.status, await res.clone().text()).toBe(200);
      const body = (await res.json()) as { id: string };
      state.billingId = body.id;
      const header = await db.select().from(schema.billingHeaders).where(eq(schema.billingHeaders.id, body.id)).get();
      expect(header?.totalAmount).toBe(11000 * n);
      const items = await db.select().from(schema.billingItems).where(eq(schema.billingItems.billingHeaderId, body.id));
      expect(items).toHaveLength(n);
      const after = await invoiceStatuses(ids);
      expect(after.every((r) => r.billingStatus === "BILLED")).toBe(true);
    });

    it(`${n}件の請求の詳細 → 明細が${n}行`, async () => {
      expect(state.billingId).toBeDefined();
      const res = await send(billingApi, `/${state.billingId}`);
      expect(res.status, await res.clone().text()).toBe(200);
      const body = (await res.json()) as { items: unknown[] };
      expect(body.items).toHaveLength(n);
    });

    it(`${n}件の請求を削除 → 売上は未請求(UNBILLED)に戻る`, async () => {
      expect(state.billingId).toBeDefined();
      const res = await send(billingApi, `/${state.billingId}`, { method: "DELETE" });
      expect(res.status, await res.clone().text()).toBe(200);
      const left = await db.select().from(schema.billingItems).where(eq(schema.billingItems.billingHeaderId, state.billingId!));
      expect(left).toHaveLength(0);
      const after = await invoiceStatuses(Array.from({ length: n }, (_, i) => `B${n}-SI${String(i + 1).padStart(3, "0")}`));
      expect(after.every((r) => r.billingStatus === "UNBILLED")).toBe(true);
    });

    it(`手入力の明細${n}行で請求を作成 → 詳細 → 削除`, async () => {
      const manualItems = Array.from({ length: n }, (_, i) => ({ itemName: `手入力${i + 1}`, quantity: 1, unitPrice: 1000 }));
      const res = await send(billingApi, "/register", json("POST", { partnerId: "P-1", mode: "PERIODIC", ...PERIOD, manualItems }));
      expect(res.status, await res.clone().text()).toBe(200);
      const { id } = (await res.json()) as { id: string };
      const detail = await send(billingApi, `/${id}`);
      expect(detail.status, await detail.clone().text()).toBe(200);
      expect(((await detail.json()) as { items: unknown[] }).items).toHaveLength(n);
      const del = await send(billingApi, `/${id}`, { method: "DELETE" });
      expect(del.status, await del.clone().text()).toBe(200);
    });

    it(`1件の売上の明細が${n}行の請求(PER_TRANSACTION)→ 詳細 → 削除で売上が未請求に戻る`, async () => {
      const [id1] = await seedInvoices(`W${n}`, 1, n);
      const res = await send(billingApi, "/register", json("POST", { partnerId: "P-1", mode: "PER_TRANSACTION", billingDate: "2026-12-31", salesInvoiceIds: [id1] }));
      expect(res.status, await res.clone().text()).toBe(200);
      const { id } = (await res.json()) as { id: string };
      const detail = await send(billingApi, `/${id}`);
      expect(detail.status, await detail.clone().text()).toBe(200);
      const del = await send(billingApi, `/${id}`, { method: "DELETE" });
      expect(del.status, await del.clone().text()).toBe(200);
      const after = await invoiceStatuses([id1]);
      expect(after[0]?.billingStatus).toBe("UNBILLED");
    });
  });

  describe(`支払: 仕入計上${n}件をまとめる`, () => {
    beforeAll(async () => {
      await resetTables();
    });

    it(`${n}件の仕入計上を PERIODIC で支払に作成 → 仕入は支払済みへ進み、削除で未払に戻る`, async () => {
      const ids = await seedRecognitions(`P${n}`, n);
      const res = await send(paymentApi, "/register", json("POST", { partnerId: "P-1", mode: "PERIODIC", paymentDate: "2026-12-31", periodStart: "2026-12-01", periodEnd: "2026-12-31", purchaseRecognitionIds: ids }));
      expect(res.status, await res.clone().text()).toBe(200);
      const { id } = (await res.json()) as { id: string };
      state.paymentId = id;
      const items = await db.select().from(schema.paymentHeaderItems).where(eq(schema.paymentHeaderItems.paymentHeaderId, id));
      expect(items).toHaveLength(n);
      const detail = await send(paymentApi, `/${id}`);
      expect(detail.status, await detail.clone().text()).toBe(200);
      const del = await send(paymentApi, `/${id}`, { method: "DELETE" });
      expect(del.status, await del.clone().text()).toBe(200);
      const after = await recognitionStatuses(ids);
      expect(after.every((r) => r.paymentStatus === "UNPAID")).toBe(true);
    });

    it(`手入力の明細${n}行で支払を作成 → 詳細 → 削除`, async () => {
      const manualItems = Array.from({ length: n }, (_, i) => ({ itemName: `手入力${i + 1}`, amount: 1000, taxAmount: 0 }));
      const res = await send(paymentApi, "/register", json("POST", { partnerId: "P-1", mode: "PERIODIC", paymentDate: "2026-12-31", periodStart: "2026-12-01", periodEnd: "2026-12-31", manualItems }));
      expect(res.status, await res.clone().text()).toBe(200);
      const { id } = (await res.json()) as { id: string };
      const detail = await send(paymentApi, `/${id}`);
      expect(detail.status, await detail.clone().text()).toBe(200);
      const del = await send(paymentApi, `/${id}`, { method: "DELETE" });
      expect(del.status, await del.clone().text()).toBe(200);
    });

    it(`検収記録${n}件を支払にまとめる(金額指定)→ 詳細 → 削除で検収は支払対象に戻る`, async () => {
      const recIds = await seedReceipts(`RC${n}-`, n);
      const res = await send(paymentApi, "/register", json("POST", { partnerId: "P-1", mode: "PERIODIC", paymentDate: "2026-12-31", periodStart: "2026-12-01", periodEnd: "2026-12-31", itemReceipts: recIds.map((id) => ({ id, amount: 1000, taxAmount: 100 })) }));
      expect(res.status, await res.clone().text()).toBe(200);
      const { id } = (await res.json()) as { id: string };
      const items = await db.select().from(schema.paymentHeaderItems).where(eq(schema.paymentHeaderItems.paymentHeaderId, id));
      expect(items).toHaveLength(n);
      const header = await db.select().from(schema.paymentHeaders).where(eq(schema.paymentHeaders.id, id)).get();
      expect(header?.totalAmount).toBe(1000 * n);
      expect(header?.taxAmount).toBe(100 * n);
      const detail = await send(paymentApi, `/${id}`);
      expect(detail.status, await detail.clone().text()).toBe(200);
      const del = await send(paymentApi, `/${id}`, { method: "DELETE" });
      expect(del.status, await del.clone().text()).toBe(200);
      // 検収は再び支払に使える(支払の行は消えている)
      const again = await send(paymentApi, "/register", json("POST", { partnerId: "P-1", mode: "PERIODIC", paymentDate: "2026-12-31", periodStart: "2026-12-01", periodEnd: "2026-12-31", itemReceipts: recIds.map((rid) => ({ id: rid, amount: 1000, taxAmount: 100 })) }));
      expect(again.status, await again.clone().text()).toBe(200);
    });

    it(`1件の仕入計上の明細が${n}行の支払(PER_TRANSACTION)→ 詳細 → 削除で仕入が未払に戻る`, async () => {
      const [rid] = await seedRecognitions(`Q${n}`, 1, n);
      const res = await send(paymentApi, "/register", json("POST", { partnerId: "P-1", mode: "PER_TRANSACTION", paymentDate: "2026-12-31", purchaseRecognitionIds: [rid] }));
      expect(res.status, await res.clone().text()).toBe(200);
      const { id } = (await res.json()) as { id: string };
      const detail = await send(paymentApi, `/${id}`);
      expect(detail.status, await detail.clone().text()).toBe(200);
      const del = await send(paymentApi, `/${id}`, { method: "DELETE" });
      expect(del.status, await del.clone().text()).toBe(200);
      const after = await recognitionStatuses([rid]);
      expect(after[0]?.paymentStatus).toBe("UNPAID");
    });
  });
}

// 入金・出金の一括消込(CSV 取込)。請求・支払を n 件まとめて消込む
function csvOf(header: string[], rows: string[][]) {
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return [header.map(q).join(","), ...rows.map((r) => r.map(q).join(","))].join("\n") + "\n";
}

for (const n of [5, 120]) {
  describe(`一括消込(CSV): ${n}件`, () => {
    beforeAll(async () => {
      await resetTables();
    });

    it(`請求${n}件を入金のCSVで一括消込 → 各請求は全額消込済み・入金は${n}件`, async () => {
      await insertAll(
        schema.billingHeaders,
        Array.from({ length: n }, (_, i) => ({ id: `BLK${n}-${i + 1}`, partnerId: "P-1", billingDate: now, mode: "PER_TRANSACTION", status: "ISSUED", totalAmount: 11000, taxAmount: 1000, reconciledAmount: 0, reconciliationStatus: "UNRECONCILED", ...audit })),
      );
      const csv = csvOf(["billingHeaderId", "receivedDate", "amount", "method", "memo"], Array.from({ length: n }, (_, i) => [`BLK${n}-${i + 1}`, "2026-12-20", "11000", "BANK_TRANSFER", "一括"]));
      const fd = new FormData();
      fd.append("file", new File([csv], "receipts.csv", { type: "text/csv" }));
      const res = await send(billingApi, "/payment-receipts/bulk-register", { method: "POST", body: fd });
      expect(res.status, await res.clone().text()).toBe(200);
      const receipts = await db.select().from(schema.paymentReceipts);
      expect(receipts.filter((r) => r.billingHeaderId?.startsWith(`BLK${n}-`))).toHaveLength(n);
      const headers = await db.select().from(schema.billingHeaders);
      expect(headers.filter((h) => h.id.startsWith(`BLK${n}-`)).every((h) => h.reconciledAmount === 11000)).toBe(true);
    });

    it(`支払${n}件を出金のCSVで一括消込 → 各支払は全額消込済み・出金は${n}件`, async () => {
      await insertAll(
        schema.paymentHeaders,
        Array.from({ length: n }, (_, i) => ({ id: `PYK${n}-${i + 1}`, partnerId: "P-1", title: "支払", paymentDate: now, mode: "PER_TRANSACTION", status: "ISSUED", totalAmount: 11000, taxAmount: 1000, reconciledAmount: 0, reconciliationStatus: "UNRECONCILED", ...audit })),
      );
      const csv = csvOf(["paymentHeaderId", "paidDate", "amount", "method", "memo"], Array.from({ length: n }, (_, i) => [`PYK${n}-${i + 1}`, "2026-12-20", "11000", "BANK_TRANSFER", "一括"]));
      const fd = new FormData();
      fd.append("file", new File([csv], "disbursements.csv", { type: "text/csv" }));
      const res = await send(paymentApi, "/disbursements/bulk-register", { method: "POST", body: fd });
      expect(res.status, await res.clone().text()).toBe(200);
      const disb = await db.select().from(schema.paymentDisbursements);
      expect(disb.filter((r) => r.paymentHeaderId.startsWith(`PYK${n}-`))).toHaveLength(n);
      const headers = await db.select().from(schema.paymentHeaders);
      expect(headers.filter((h) => h.id.startsWith(`PYK${n}-`)).every((h) => h.reconciledAmount === 11000)).toBe(true);
    });
  });
}
