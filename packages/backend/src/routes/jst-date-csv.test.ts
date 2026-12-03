import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema";
import type { Env } from "../types/env";
import type { AppContext } from "../platform/http/app-context";
import { createTestRequestScope } from "../platform/http/request-scope.test-helper";
import { PurchaseOrderRepository } from "./purchase/orders/purchase-order.repository";
import { PurchaseOrderCsvService } from "./purchase/orders/purchase-order-csv.service";
import { PurchaseRecognitionRepository } from "./purchase/recognitions/purchase-recognition.repository";
import { PurchaseRecognitionCsvService } from "./purchase/recognitions/purchase-recognition-csv.service";
import { SalesInvoiceRepository } from "./sales/invoices/sales-invoice.repository";
import { SalesInvoiceCsvService } from "./sales/invoices/sales-invoice-csv.service";
import { QuoteRepository } from "./sales/quotes/quote.repository";
import { QuoteCsvService } from "./sales/quotes/quote-csv.service";
import { SalesOrderRepository } from "./sales/orders/sales-order.repository";
import { SalesOrderCsvService } from "./sales/orders/sales-order-csv.service";
import { PaymentRepository } from "./purchase/payment/payment.repository";
import { PaymentCsvService } from "./purchase/payment/payment-csv.service";
import { BillingRepository } from "./sales/billing/billing.repository";
import { BillingCsvService } from "./sales/billing/billing-csv.service";
import { DepartmentsRepository } from "./admin/departments/departments.repository";
import { DepartmentsService } from "./admin/departments/departments.service";

// BUG-043 / TSK-019 19-33: 日本時間の日付。テストの現在時刻は 2026-12-02 16:00 UTC(= 日本時間 2026-12-03 01:00)
// ここで UTC の日付で作ると 12-02、日本時間の日付なら 12-03 になる
const FAKE_NOW = new Date("2026-12-02T16:00:00Z");
const JST_NEXT_DAY_INSTANT = "2026-12-02T16:00:00Z";
const TODAY_JST_MIDNIGHT = new Date("2026-12-03T00:00:00Z");

const db = drizzle(env.DB, { schema });

function buildTestApp() {
  return new Hono<{ Bindings: Env }>();
}

async function withContext<T>(fn: (c: AppContext) => Promise<T>): Promise<T> {
  const app = buildTestApp();
  let result!: T;
  let caughtError: unknown;
  app.get("/run", async (c) => {
    try {
      result = await fn(c);
    } catch (err) {
      caughtError = err;
    }
    return c.json({});
  });
  const ctx = createExecutionContext();
  await app.request("/run", {}, env, ctx);
  await waitOnExecutionContext(ctx);
  if (caughtError) throw caughtError;
  return result;
}

// 空の表からの書き出し(ヘッダの行だけ)で列の並びを取り、その並びに合わせて1行の CSV を作る
function headerOf(csvText: string): string[] {
  const firstLine = csvText.replace(/^﻿/, "").split(/\r?\n/)[0];
  return firstLine.split(",").map((h) => h.replace(/^"|"$/g, ""));
}

function csvWithRow(header: string[], row: Record<string, string>): File {
  const line = header.map((h) => row[h] ?? "").join(",");
  return new File([[header.join(","), line].join("\n")], "import.csv", { type: "text/csv" });
}

function lineOf(csvText: string, id: string): string {
  return csvText.split(/\r?\n/).find((l) => l.includes(id)) ?? "";
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FAKE_NOW);

  await db.delete(schema.paymentReceipts);
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.paymentDisbursements);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.departments);
  await db.delete(schema.partners);
  await db.delete(schema.users);

  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: FAKE_NOW,
    updatedAt: FAKE_NOW,
  });
  await db.insert(schema.partners).values({
    id: "P-1",
    name: "取引先1",
    createdBy: "EMP001",
    createdAt: FAKE_NOW,
    updatedBy: "EMP001",
    updatedAt: FAKE_NOW,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

type CsvCase = {
  name: string;
  // 空の表の書き出し(列の並びを取るため)
  exportCsv: (c: AppContext) => Promise<string>;
  importCsv: (c: AppContext, file: File) => Promise<unknown>;
  row: Record<string, string>;
  dateColumn: string;
  readStoredDate: (id: string) => Promise<Date | null | undefined>;
  id: string;
};

const CSV_CASES: CsvCase[] = [
  {
    name: "仕入の計上(PurchaseRecognitionCsvService)",
    id: "PR-JST-1",
    dateColumn: "recognitionDate",
    row: { id: "PR-JST-1", partnerId: "P-1", title: "計上", status: "DRAFT", documentType: "PURCHASE", totalAmount: "0", taxAmount: "0" },
    exportCsv: (c) => new PurchaseRecognitionCsvService(new PurchaseRecognitionRepository(c.env.DB), createTestRequestScope(c.env)).exportCsv(),
    importCsv: (c, file) => new PurchaseRecognitionCsvService(new PurchaseRecognitionRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(file),
    readStoredDate: async (id) =>
      (await db.select().from(schema.purchaseRecognitions).where(eq(schema.purchaseRecognitions.id, id)))[0]?.recognitionDate,
  },
  {
    name: "発注(PurchaseOrderCsvService)",
    id: "PO-JST-1",
    dateColumn: "orderDate",
    row: { id: "PO-JST-1", partnerId: "P-1", title: "発注", status: "DRAFT", totalAmount: "0", taxAmount: "0" },
    exportCsv: (c) => new PurchaseOrderCsvService(new PurchaseOrderRepository(c.env.DB), createTestRequestScope(c.env)).exportCsv(),
    importCsv: (c, file) => new PurchaseOrderCsvService(new PurchaseOrderRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(file),
    readStoredDate: async (id) => (await db.select().from(schema.orders).where(eq(schema.orders.id, id)))[0]?.orderDate,
  },
  {
    name: "売上の請求(SalesInvoiceCsvService)",
    id: "SI-JST-1",
    dateColumn: "invoiceDate",
    row: { id: "SI-JST-1", partnerId: "P-1", title: "売上", status: "DRAFT", documentType: "SALE", totalAmount: "0", taxAmount: "0" },
    exportCsv: (c) => new SalesInvoiceCsvService(new SalesInvoiceRepository(c.env.DB), createTestRequestScope(c.env)).exportCsv(),
    importCsv: (c, file) => new SalesInvoiceCsvService(new SalesInvoiceRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(file),
    readStoredDate: async (id) => (await db.select().from(schema.salesInvoices).where(eq(schema.salesInvoices.id, id)))[0]?.invoiceDate,
  },
  {
    name: "見積(QuoteCsvService)",
    id: "Q-JST-1",
    dateColumn: "quoteDate",
    row: { id: "Q-JST-1", partnerId: "P-1", title: "見積", status: "DRAFT", totalAmount: "0", taxAmount: "0" },
    exportCsv: (c) => new QuoteCsvService(new QuoteRepository(c.env.DB), createTestRequestScope(c.env)).exportCsv(),
    importCsv: (c, file) => new QuoteCsvService(new QuoteRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(file),
    readStoredDate: async (id) => (await db.select().from(schema.quotes).where(eq(schema.quotes.id, id)))[0]?.quoteDate,
  },
  {
    name: "受注(SalesOrderCsvService)",
    id: "SO-JST-1",
    dateColumn: "orderDate",
    row: { id: "SO-JST-1", partnerId: "P-1", title: "受注", status: "DRAFT", totalAmount: "0", taxAmount: "0" },
    exportCsv: (c) => new SalesOrderCsvService(new SalesOrderRepository(c.env.DB), createTestRequestScope(c.env)).exportCsv(),
    importCsv: (c, file) => new SalesOrderCsvService(new SalesOrderRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(file),
    readStoredDate: async (id) => (await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, id)))[0]?.orderDate,
  },
  {
    name: "支払(PaymentCsvService)",
    id: "PH-JST-1",
    dateColumn: "paymentDate",
    row: { id: "PH-JST-1", partnerId: "P-1", title: "支払", mode: "PER_TRANSACTION", status: "DRAFT", totalAmount: "0", taxAmount: "0" },
    exportCsv: (c) => new PaymentCsvService(new PaymentRepository(c.env.DB), createTestRequestScope(c.env)).exportCsv(),
    importCsv: (c, file) => new PaymentCsvService(new PaymentRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(file),
    readStoredDate: async (id) => (await db.select().from(schema.paymentHeaders).where(eq(schema.paymentHeaders.id, id)))[0]?.paymentDate,
  },
  {
    name: "請求(BillingCsvService)",
    id: "BL-JST-1",
    dateColumn: "billingDate",
    row: { id: "BL-JST-1", partnerId: "P-1", title: "請求", mode: "PER_TRANSACTION", status: "DRAFT", totalAmount: "0", taxAmount: "0" },
    exportCsv: (c) => new BillingCsvService(new BillingRepository(c.env.DB), createTestRequestScope(c.env)).exportCsv(),
    importCsv: (c, file) => new BillingCsvService(new BillingRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(file),
    readStoredDate: async (id) => (await db.select().from(schema.billingHeaders).where(eq(schema.billingHeaders.id, id)))[0]?.billingDate,
  },
];

describe("CSV取込: 日付の空欄は、今日(日本時間)の日付の UTC 0時で入る(フォームの入力と同じ形)", () => {
  for (const c of CSV_CASES) {
    it(`${c.name}: 日付が空欄なら今日(JST)の 0時(UTC)`, async () => {
      const header = headerOf(await withContext((ctx) => c.exportCsv(ctx)));
      await withContext((ctx) => c.importCsv(ctx, csvWithRow(header, { ...c.row, [c.dateColumn]: "" })));
      expect(await c.readStoredDate(c.id)).toEqual(TODAY_JST_MIDNIGHT);
    });
  }
});

describe("CSV書き出し: 時刻付きの日時は、日本時間の日付で出る", () => {
  for (const c of CSV_CASES) {
    it(`${c.name}: 2026-12-02 16:00 UTC の日時は 2026-12-03 と出る`, async () => {
      const header = headerOf(await withContext((ctx) => c.exportCsv(ctx)));
      await withContext((ctx) => c.importCsv(ctx, csvWithRow(header, { ...c.row, [c.dateColumn]: JST_NEXT_DAY_INSTANT })));
      const text = await withContext((ctx) => c.exportCsv(ctx));
      expect(lineOf(text, c.id)).toContain('"2026-12-03"');
    });
  }
});

describe("入金消込CSV(請求): 記録日時(reconciledAt)と入金日の書き出し", () => {
  it("入金日と記録日時は、日本時間の日付で出る", async () => {
    await db.insert(schema.billingHeaders).values({
      id: "BL-JST-R",
      partnerId: "P-1",
      billingDate: FAKE_NOW,
      mode: "PER_TRANSACTION",
      status: "ISSUED",
      totalAmount: 10000,
      taxAmount: 1000,
      reconciledAmount: 0,
      reconciliationStatus: "UNRECONCILED",
      createdBy: "EMP001",
      createdAt: FAKE_NOW,
      updatedBy: "EMP001",
      updatedAt: FAKE_NOW,
    });
    const header = headerOf(await withContext((c) => new BillingCsvService(new BillingRepository(c.env.DB), createTestRequestScope(c.env)).exportPaymentReceiptsCsv()));
    await withContext((c) =>
      new BillingCsvService(new BillingRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportPaymentReceiptsCsv(
        csvWithRow(header, {
          id: "PR-JST-1",
          billingHeaderId: "BL-JST-R",
          receivedDate: JST_NEXT_DAY_INSTANT,
          amount: "10000",
          method: "BANK_TRANSFER",
        }),
      ),
    );
    const text = await withContext((c) => new BillingCsvService(new BillingRepository(c.env.DB), createTestRequestScope(c.env)).exportPaymentReceiptsCsv());
    const line = lineOf(text, "BL-JST-R");
    // receivedDate と reconciledAt(取込の時刻 = 今)の両方が 12-03 になる
    expect(line.match(/"2026-12-03"/g)).toHaveLength(2);
  });
});

describe("部署マスタ: 有効開始日の既定値と書き出し", () => {
  const makeService = (env: Env) => new DepartmentsService(new DepartmentsRepository(env), createTestRequestScope(env));

  it("有効開始日を省略して登録すると、今日(JST)の 0時(UTC)になる", async () => {
    await withContext((c) =>
      makeService(c.env).createDepartment({ id: "D-JST-1", name: "営業部", parentDepartmentId: null, memo: null, validFrom: null, validTo: null }),
    );
    const [row] = await db.select().from(schema.departments).where(eq(schema.departments.id, "D-JST-1"));
    expect(row.validFrom).toEqual(TODAY_JST_MIDNIGHT);
  });

  it("無期限に戻すと、有効開始日は今日(JST)の 0時(UTC)になる", async () => {
    await db.insert(schema.departments).values({
      surrogateId: "SD-JST-2",
      id: "D-JST-2",
      name: "総務部",
      validFrom: new Date("2026-01-01T00:00:00Z"),
      validTo: new Date("2026-06-30T00:00:00Z"),
      createdBy: "EMP001",
      createdAt: FAKE_NOW,
      updatedBy: "EMP001",
      updatedAt: FAKE_NOW,
    });
    await withContext((c) => makeService(c.env).restoreDepartment("SD-JST-2"));
    const [row] = await db.select().from(schema.departments).where(eq(schema.departments.surrogateId, "SD-JST-2"));
    expect(row.validFrom).toEqual(TODAY_JST_MIDNIGHT);
  });

  it("書き出しの有効開始日は、日本時間の日付で出る", async () => {
    await db.insert(schema.departments).values({
      surrogateId: "SD-JST-3",
      id: "D-JST-3",
      name: "経理部",
      validFrom: new Date(JST_NEXT_DAY_INSTANT),
      validTo: null,
      createdBy: "EMP001",
      createdAt: FAKE_NOW,
      updatedBy: "EMP001",
      updatedAt: FAKE_NOW,
    });
    const csv = await withContext((c) => makeService(c.env).generateCsv());
    const text = typeof csv === "string" ? csv : new TextDecoder().decode(csv as Uint8Array);
    expect(lineOf(text, "D-JST-3")).toContain('"2026-12-03"');
  });
});
