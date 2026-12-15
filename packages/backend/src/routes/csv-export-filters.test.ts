import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema";
import * as logSchema from "../db/audit-schema";
import { salesOrdersRouter } from "./sales/orders/index";
import { quotesRouter } from "./sales/quotes/index";
import { salesInvoicesRouter } from "./sales/invoices/index";
import { billingRouter } from "./sales/billing/index";
import { purchaseOrdersRouter } from "./purchase/orders/index";
import { purchaseRequisitionsRouter } from "./purchase/requisitions/index";
import { purchaseRecognitionsRouter } from "./purchase/recognitions/index";
import { paymentRouter } from "./purchase/payment/index";
import {
  asUserWithScreenPermissions,
  PURCHASE_SCREEN_RESOURCES,
  SALES_SCREEN_RESOURCES,
} from "../../test/support/screen-permission";

// PERF-14 フェーズ2: 一覧 CSV(8 本)は、一覧と同じ検索条件で伝票を絞る。
// 条件が無ければ従来どおり全件。明細は伝票単位で絞るので、絞られた伝票の明細は全行出る。

const db = drizzle(env.DB, { schema });
const logDb = drizzle(env.DB_LOG, { schema: logSchema });

const now = new Date("2026-12-01T00:00:00+09:00");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

async function get(app: { request: (path: string, init: object, e: unknown, ctx: ExecutionContext) => Promise<Response> }, path: string) {
  const ctx = createExecutionContext();
  const res = await app.request(path, {}, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** CSV の本文(BOM 付き)から、ヘッダーの "id" 列の値を行の順に返す */
function csvIds(text: string): string[] {
  const [header, ...rows] = text.replace(/^﻿/, "").split("\n").filter((line) => line !== "");
  const idx = header.split(",").indexOf("id");
  expect(idx).toBeGreaterThanOrEqual(0);
  return rows.map((row) => row.split(",")[idx].replace(/^"|"$/g, ""));
}

function countOf(ids: string[], id: string): number {
  return ids.filter((x) => x === id).length;
}

// 取引先: P-1 は得意先・仕入先の両方(一覧の絞り込みの対象)、P-2 はもう一方の取引先
async function seedPartners() {
  await db
    .insert(schema.partners)
    .values([
      { id: "P-1", name: "取引先1", type: "BOTH", ...audit },
      { id: "P-2", name: "取引先2", type: "BOTH", ...audit },
    ])
    .onConflictDoNothing();
  await db.insert(schema.units).values({ code: "EA", name: "個", ...audit }).onConflictDoNothing();
}

/**
 * 伝票 A(P-1 の 2 行)と伝票 B(P-2 の 1 行)を入れる。
 * A の行 1 だけ品目名を変えて、品目名の絞り込み(受注)で A の全行が出るかを確かめられるようにする。
 */
async function seedSalesOrders() {
  for (const [id, partnerId, names] of [
    ["SO-A", "P-1", ["ZX-100 本体", "ネジ"]],
    ["SO-B", "P-2", ["ネジ"]],
  ] as const) {
    await db.insert(schema.salesOrders).values({ id, title: `受注 ${id}`, partnerId, orderDate: now, status: "DRAFT", totalAmount: 0, taxAmount: 0, ...audit });
    await db.insert(schema.salesOrderItems).values(
      names.map((itemName, i) => ({
        id: `${id}-L${i + 1}`,
        salesOrderId: id,
        itemName,
        quantity: 1,
        unitPrice: 100,
        amount: 100,
        sortOrder: i + 1,
      })),
    );
  }
}

async function seedQuotes() {
  for (const [id, partnerId, names] of [
    ["QT-A", "P-1", ["見積品A", "見積品B"]],
    ["QT-B", "P-2", ["見積品C"]],
  ] as const) {
    await db.insert(schema.quotes).values({ id, title: `見積 ${id}`, partnerId, quoteDate: now, status: "DRAFT", totalAmount: 0, taxAmount: 0, ...audit });
    await db.insert(schema.quoteItems).values(
      names.map((itemName, i) => ({ id: `${id}-L${i + 1}`, quoteId: id, itemName, quantity: 1, unitPrice: 100, amount: 100, sortOrder: i + 1 })),
    );
  }
}

async function seedSalesInvoices() {
  for (const [id, partnerId, names] of [
    ["SI-A", "P-1", ["売上品A", "売上品B"]],
    ["SI-B", "P-2", ["売上品C"]],
  ] as const) {
    await db.insert(schema.salesInvoices).values({ id, title: `売上 ${id}`, partnerId, invoiceDate: now, status: "DRAFT", totalAmount: 0, taxAmount: 0, ...audit });
    await db.insert(schema.salesInvoiceItems).values(
      names.map((itemName, i) => ({ id: `${id}-L${i + 1}`, salesInvoiceId: id, itemName, quantity: 1, unitPrice: 100, amount: 100, sortOrder: i + 1 })),
    );
  }
}

async function seedBillings() {
  for (const [id, partnerId, names] of [
    ["BL-A", "P-1", ["請求品A", "請求品B"]],
    ["BL-B", "P-2", ["請求品C"]],
  ] as const) {
    await db.insert(schema.billingHeaders).values({ id, title: `請求 ${id}`, partnerId, billingDate: now, mode: "NORMAL", status: "DRAFT", totalAmount: 0, taxAmount: 0, ...audit });
    await db.insert(schema.billingItems).values(
      names.map((itemName, i) => ({ id: `${id}-L${i + 1}`, billingHeaderId: id, itemName, quantity: 1, unitPrice: 100, amount: 100, taxAmount: 0, sortOrder: i + 1 })),
    );
  }
}

async function seedPurchaseOrders() {
  for (const [id, partnerId, names] of [
    ["PO-A", "P-1", ["仕入品A", "仕入品B"]],
    ["PO-B", "P-2", ["仕入品C"]],
  ] as const) {
    await db.insert(schema.orders).values({ id, title: `発注 ${id}`, partnerId, orderDate: now, status: "DRAFT", totalAmount: 0, taxAmount: 0, ...audit });
    await db.insert(schema.orderItems).values(
      names.map((itemName, i) => ({ id: `${id}-L${i + 1}`, orderId: id, itemName, quantity: 1, unitPrice: 100, amount: 100, sortOrder: i + 1 })),
    );
  }
}

async function seedRequisitions() {
  await db
    .insert(schema.departments)
    .values({ surrogateId: "DEPT-PR", id: "DEPT-PR", name: "購買部", validFrom: now, ...audit })
    .onConflictDoNothing();
  // 申請は状態(status)で絞る
  for (const [id, status, names] of [
    ["PR-A", "DRAFT", ["申請品A", "申請品B"]],
    ["PR-B", "SUBMITTED", ["申請品C"]],
  ] as const) {
    await db.insert(schema.purchaseRequests).values({
      id,
      title: `申請 ${id}`,
      departmentSurrogateId: "DEPT-PR",
      applicantId: "EMP001",
      requestType: "ONE_TIME",
      status,
      totalAmount: 0,
      ...audit,
    });
    await db.insert(schema.purchaseRequestItems).values(
      names.map((itemName, i) => ({ id: `${id}-L${i + 1}`, requestId: id, itemName, quantity: 1, estimatedUnitPrice: 100, sortOrder: i + 1 })),
    );
  }
}

async function seedRecognitions() {
  for (const [id, partnerId, names] of [
    ["PRC-A", "P-1", ["仕入計上品A", "仕入計上品B"]],
    ["PRC-B", "P-2", ["仕入計上品C"]],
  ] as const) {
    await db.insert(schema.purchaseRecognitions).values({ id, title: `仕入 ${id}`, partnerId, recognitionDate: now, status: "DRAFT", totalAmount: 0, taxAmount: 0, ...audit });
    await db.insert(schema.purchaseRecognitionItems).values(
      names.map((itemName, i) => ({ id: `${id}-L${i + 1}`, purchaseRecognitionId: id, itemName, quantity: 1, unitPrice: 100, amount: 100, sortOrder: i + 1 })),
    );
  }
}

async function seedPayments() {
  for (const [id, partnerId, names] of [
    ["PAY-A", "P-1", ["支払品A", "支払品B"]],
    ["PAY-B", "P-2", ["支払品C"]],
  ] as const) {
    await db.insert(schema.paymentHeaders).values({ id, title: `支払 ${id}`, partnerId, paymentDate: now, mode: "NORMAL", status: "DRAFT", totalAmount: 0, taxAmount: 0, ...audit });
    await db.insert(schema.paymentHeaderItems).values(
      names.map((itemName, i) => ({ id: `${id}-L${i + 1}`, paymentHeaderId: id, itemName, quantity: 1, unitPrice: 100, amount: 100, taxAmount: 0, sortOrder: i + 1 })),
    );
  }
}

beforeEach(async () => {
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.purchaseRequestItems);
  await db.delete(schema.purchaseRequests);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.items);
  await logDb.delete(logSchema.auditLogs);
  await seedPartners();
});

const salesOrders = asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES);
const quotes = asUserWithScreenPermissions(quotesRouter, SALES_SCREEN_RESOURCES);
const salesInvoices = asUserWithScreenPermissions(salesInvoicesRouter, SALES_SCREEN_RESOURCES);
const billing = asUserWithScreenPermissions(billingRouter, SALES_SCREEN_RESOURCES);
const purchaseOrders = asUserWithScreenPermissions(purchaseOrdersRouter, PURCHASE_SCREEN_RESOURCES);
const requisitions = asUserWithScreenPermissions(purchaseRequisitionsRouter, PURCHASE_SCREEN_RESOURCES);
const recognitions = asUserWithScreenPermissions(purchaseRecognitionsRouter, PURCHASE_SCREEN_RESOURCES);
const payments = asUserWithScreenPermissions(paymentRouter, PURCHASE_SCREEN_RESOURCES);

describe("PERF-14: 受注 CSV の検索条件", () => {
  beforeEach(seedSalesOrders);

  it("条件が無ければ全件(伝票の全行)", async () => {
    const res = await get(salesOrders, "/csv-download");
    expect(res.status).toBe(200);
    const ids = csvIds(await res.text());
    expect(countOf(ids, "SO-A")).toBe(2);
    expect(countOf(ids, "SO-B")).toBe(1);
  });

  it("取引先で絞ると、その取引先の伝票だけ出る", async () => {
    const res = await get(salesOrders, "/csv-download?partnerId=P-1");
    const ids = csvIds(await res.text());
    expect(countOf(ids, "SO-A")).toBe(2);
    expect(countOf(ids, "SO-B")).toBe(0);
  });

  it("品目名で絞ると、一致した明細を含む伝票の全行が出る(一致しなかった明細の行も残る)", async () => {
    const res = await get(salesOrders, "/csv-download?itemName=ZX-100");
    const text = await res.text();
    const ids = csvIds(text);
    expect(countOf(ids, "SO-A")).toBe(2);
    expect(countOf(ids, "SO-B")).toBe(0);
    expect(text).toContain("ネジ");
  });

  it("page・limit・sort は CSV では無視される(伝票 A の 2 行は両方出る)", async () => {
    const res = await get(salesOrders, "/csv-download?partnerId=P-1&page=1&limit=1&sortBy=id&sortOrder=desc");
    const ids = csvIds(await res.text());
    expect(countOf(ids, "SO-A")).toBe(2);
  });
});

describe("PERF-14: 見積・売上・請求・発注・申請・仕入・支払の CSV の検索条件", () => {
  it("見積: 条件が無ければ全件、取引先で絞ると一致する見積だけ", async () => {
    await seedQuotes();
    const all = csvIds(await (await get(quotes, "/csv-download")).text());
    expect([countOf(all, "QT-A"), countOf(all, "QT-B")]).toEqual([2, 1]);
    const filtered = csvIds(await (await get(quotes, "/csv-download?partnerId=P-1")).text());
    expect([countOf(filtered, "QT-A"), countOf(filtered, "QT-B")]).toEqual([2, 0]);
  });

  it("売上: 条件が無ければ全件、取引先で絞ると一致する売上だけ", async () => {
    await seedSalesInvoices();
    const all = csvIds(await (await get(salesInvoices, "/csv-download")).text());
    expect([countOf(all, "SI-A"), countOf(all, "SI-B")]).toEqual([2, 1]);
    const filtered = csvIds(await (await get(salesInvoices, "/csv-download?partnerId=P-2")).text());
    expect([countOf(filtered, "SI-A"), countOf(filtered, "SI-B")]).toEqual([0, 1]);
  });

  it("請求: 条件が無ければ全件、取引先で絞ると一致する請求だけ", async () => {
    await seedBillings();
    const all = csvIds(await (await get(billing, "/csv-download")).text());
    expect([countOf(all, "BL-A"), countOf(all, "BL-B")]).toEqual([2, 1]);
    const filtered = csvIds(await (await get(billing, "/csv-download?partnerId=P-1")).text());
    expect([countOf(filtered, "BL-A"), countOf(filtered, "BL-B")]).toEqual([2, 0]);
  });

  it("発注: 条件が無ければ全件、取引先で絞ると一致する発注だけ", async () => {
    await seedPurchaseOrders();
    const all = csvIds(await (await get(purchaseOrders, "/csv-download")).text());
    expect([countOf(all, "PO-A"), countOf(all, "PO-B")]).toEqual([2, 1]);
    const filtered = csvIds(await (await get(purchaseOrders, "/csv-download?partnerId=P-2")).text());
    expect([countOf(filtered, "PO-A"), countOf(filtered, "PO-B")]).toEqual([0, 1]);
  });

  it("購買申請: 条件が無ければ全件、状態で絞ると一致する申請だけ", async () => {
    await seedRequisitions();
    const all = csvIds(await (await get(requisitions, "/csv-download")).text());
    expect([countOf(all, "PR-A"), countOf(all, "PR-B")]).toEqual([2, 1]);
    const filtered = csvIds(await (await get(requisitions, "/csv-download?status=SUBMITTED")).text());
    expect([countOf(filtered, "PR-A"), countOf(filtered, "PR-B")]).toEqual([0, 1]);
  });

  it("仕入: 条件が無ければ全件、取引先で絞ると一致する仕入だけ", async () => {
    await seedRecognitions();
    const all = csvIds(await (await get(recognitions, "/csv-download")).text());
    expect([countOf(all, "PRC-A"), countOf(all, "PRC-B")]).toEqual([2, 1]);
    const filtered = csvIds(await (await get(recognitions, "/csv-download?partnerId=P-1")).text());
    expect([countOf(filtered, "PRC-A"), countOf(filtered, "PRC-B")]).toEqual([2, 0]);
  });

  it("支払: 条件が無ければ全件、取引先で絞ると一致する支払だけ", async () => {
    await seedPayments();
    const all = csvIds(await (await get(payments, "/csv-download")).text());
    expect([countOf(all, "PAY-A"), countOf(all, "PAY-B")]).toEqual([2, 1]);
    const filtered = csvIds(await (await get(payments, "/csv-download?partnerId=P-2")).text());
    expect([countOf(filtered, "PAY-A"), countOf(filtered, "PAY-B")]).toEqual([0, 1]);
  });
});
