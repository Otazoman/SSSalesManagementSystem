// BUG-164: CSV取込で明細が100行を超える場合の確認(見積・発注・購買申請・仕入・売上)。
// 各伝票を 5行 と 120行 で bulk-register(CSV取込)し、伝票1件と明細の行数を確かめる。
// 120行は、下書きの上書き(同じCSVの再取込)でも明細が 120行のままであることを確かめる。
import { it, expect, beforeEach, describe } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import type { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema";
import type { Env } from "../types/env";
import { signSessionToken } from "../platform/auth/session-token";
import { quotesRouter } from "./sales/quotes/index";
import { salesInvoicesRouter } from "./sales/invoices/index";
import { purchaseOrdersRouter } from "./purchase/orders/index";
import { purchaseRequisitionsRouter } from "./purchase/requisitions/index";
import { purchaseRecognitionsRouter } from "./purchase/recognitions/index";
import {
  grantScreenPermissionsToRole,
  SALES_SCREEN_RESOURCES,
  PURCHASE_SCREEN_RESOURCES,
} from "../../test/support/screen-permission";

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "bulk-user", createdAt: now, updatedBy: "bulk-user", updatedAt: now };
const SIZES = [5, 120] as const;
const MAX_N = 120;
const ids = Array.from({ length: MAX_N }, (_, i) => i + 1);

// 伝票ごとの設定。CSVの列名は各 *-csv.service.ts の exportCsv の列(sampledata の見出しと同じ)
type DocSpec = {
  label: string;
  router: Hono<{ Bindings: Env }>;
  docId: string;
  header: readonly string[];
  headerValues: Record<string, string>;
  lineValues: (i: number) => Record<string, string>;
  countRows: () => Promise<{ headers: number; details: number }>;
};

const DOCS: DocSpec[] = [
  {
    label: "見積",
    router: quotesRouter,
    docId: "QT-BULK-1",
    header: [
      "id", "title", "partnerId", "companyDepartment", "quoteDate", "validUntil", "status",
      "totalAmount", "taxAmount", "memo", "terms", "updatedBy", "inputPersonEmployeeNumber",
      "lineId", "itemId", "itemName", "inputType", "quantity", "unitPrice", "unitCode",
      "taxCategoryCode", "itemMemo",
    ],
    headerValues: {
      id: "QT-BULK-1", title: "見積一括取込テスト", partnerId: "CUST-1", companyDepartment: "",
      quoteDate: "2026-12-01", validUntil: "2026-12-31", status: "DRAFT", totalAmount: "0",
      taxAmount: "0", memo: "", terms: "", updatedBy: "bulk-user", inputPersonEmployeeNumber: "bulk-user",
    },
    lineValues: (i) => ({
      lineId: `QT-BULK-1-L${i}`, itemId: "ITEM1", itemName: "テスト品目", inputType: "MASTER",
      quantity: "1", unitPrice: "100", unitCode: "PCS", taxCategoryCode: "", itemMemo: "",
    }),
    countRows: async () => ({
      headers: (await db.select().from(schema.quotes).where(eq(schema.quotes.id, "QT-BULK-1"))).length,
      details: (await db.select().from(schema.quoteItems).where(eq(schema.quoteItems.quoteId, "QT-BULK-1"))).length,
    }),
  },
  {
    label: "発注",
    router: purchaseOrdersRouter,
    docId: "PO-BULK-1",
    header: [
      "id", "requestId", "partnerId", "title", "orderDate", "status", "accountCode", "totalAmount",
      "taxAmount", "memo", "companyName", "companyDepartment", "companyAddress", "companyTel",
      "companyFax", "deliveryDate", "deliveryPlace", "paymentTerms", "purchasePersonEmployeeNumber",
      "inputPersonEmployeeNumber", "isPaid", "lineId", "itemId", "itemName", "inputType", "quantity",
      "unitPrice", "unitCode", "taxCategoryCode", "itemMemo", "requestedDeliveryDate",
      "answeredDeliveryDate", "salesOrderItemId", "purchaseRequestItemId",
    ],
    headerValues: {
      id: "PO-BULK-1", requestId: "", partnerId: "SUP-1", title: "発注一括取込テスト", orderDate: "2026-12-01",
      status: "DRAFT", accountCode: "", totalAmount: "0", taxAmount: "0", memo: "", companyName: "",
      companyDepartment: "", companyAddress: "", companyTel: "", companyFax: "", deliveryDate: "",
      deliveryPlace: "", paymentTerms: "", purchasePersonEmployeeNumber: "bulk-user",
      inputPersonEmployeeNumber: "bulk-user", isPaid: "FALSE",
    },
    lineValues: (i) => ({
      lineId: `PO-BULK-1-L${i}`, itemId: "ITEM1", itemName: "テスト品目", inputType: "MASTER",
      quantity: "1", unitPrice: "100", unitCode: "PCS", taxCategoryCode: "", itemMemo: "",
      requestedDeliveryDate: "", answeredDeliveryDate: "", salesOrderItemId: "", purchaseRequestItemId: "",
    }),
    countRows: async () => ({
      headers: (await db.select().from(schema.orders).where(eq(schema.orders.id, "PO-BULK-1"))).length,
      details: (await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, "PO-BULK-1"))).length,
    }),
  },
  {
    label: "購買申請",
    router: purchaseRequisitionsRouter,
    docId: "PR-BULK-1",
    header: [
      "id", "title", "departmentSurrogateId", "applicantId", "inputPersonEmployeeNumber", "requestType",
      "status", "partnerId", "partnerName", "partnerInputType", "projectId", "totalAmount", "taxAmount",
      "memo", "itemId", "itemName", "inputType", "quantity", "estimatedUnitPrice", "unitCode",
      "taxCategoryCode", "itemMemo",
    ],
    headerValues: {
      id: "PR-BULK-1", title: "購買申請一括取込テスト", departmentSurrogateId: "0031", applicantId: "bulk-user",
      inputPersonEmployeeNumber: "bulk-user", requestType: "ONE_TIME", status: "DRAFT", partnerId: "SUP-1",
      partnerName: "", partnerInputType: "MASTER", projectId: "", totalAmount: "0", taxAmount: "0", memo: "",
    },
    lineValues: (i) => ({
      itemId: "ITEM1", itemName: "テスト品目", inputType: "MASTER", quantity: "1",
      estimatedUnitPrice: "100", unitCode: "PCS", taxCategoryCode: "", itemMemo: "",
    }),
    countRows: async () => ({
      headers: (await db.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, "PR-BULK-1"))).length,
      details: (await db.select().from(schema.purchaseRequestItems).where(eq(schema.purchaseRequestItems.requestId, "PR-BULK-1"))).length,
    }),
  },
  {
    label: "仕入",
    router: purchaseRecognitionsRouter,
    docId: "PC-BULK-1",
    header: [
      "id", "title", "partnerId", "orderId", "companyDepartment", "recognitionDate", "status",
      "documentType", "originalRecognitionId", "totalAmount", "taxAmount", "memo", "paymentStatus",
      "purchasePersonEmployeeNumber", "inputPersonEmployeeNumber", "itemId", "itemName", "inputType",
      "sourceOrderItemId", "quantity", "unitPrice", "unitCode", "taxCategoryCode", "itemMemo",
    ],
    headerValues: {
      id: "PC-BULK-1", title: "仕入一括取込テスト", partnerId: "SUP-1", orderId: "PO-BULK",
      companyDepartment: "", recognitionDate: "2026-12-01", status: "DRAFT", documentType: "PURCHASE",
      originalRecognitionId: "", totalAmount: "0", taxAmount: "0", memo: "", paymentStatus: "UNPAID",
      purchasePersonEmployeeNumber: "bulk-user", inputPersonEmployeeNumber: "bulk-user",
    },
    lineValues: (i) => ({
      itemId: "ITEM1", itemName: "テスト品目", inputType: "MASTER", sourceOrderItemId: `POI-${i}`,
      quantity: "1", unitPrice: "80", unitCode: "PCS", taxCategoryCode: "", itemMemo: "",
    }),
    countRows: async () => ({
      headers: (await db.select().from(schema.purchaseRecognitions).where(eq(schema.purchaseRecognitions.id, "PC-BULK-1"))).length,
      details: (await db.select().from(schema.purchaseRecognitionItems).where(eq(schema.purchaseRecognitionItems.purchaseRecognitionId, "PC-BULK-1"))).length,
    }),
  },
  {
    label: "売上",
    router: salesInvoicesRouter,
    docId: "SI-BULK-1",
    header: [
      "id", "title", "partnerId", "salesOrderId", "companyDepartment", "invoiceDate", "status",
      "documentType", "originalInvoiceId", "totalAmount", "taxAmount", "memo", "billingStatus",
      "salesPersonEmployeeNumber", "inputPersonEmployeeNumber", "itemId", "itemName", "inputType",
      "sourceOrderItemId", "quantity", "unitPrice", "unitCode", "taxCategoryCode", "itemMemo",
    ],
    headerValues: {
      id: "SI-BULK-1", title: "売上一括取込テスト", partnerId: "CUST-1", salesOrderId: "SO-BULK",
      companyDepartment: "", invoiceDate: "2026-12-01", status: "DRAFT", documentType: "SALE",
      originalInvoiceId: "", totalAmount: "0", taxAmount: "0", memo: "", billingStatus: "UNBILLED",
      salesPersonEmployeeNumber: "bulk-user", inputPersonEmployeeNumber: "bulk-user",
    },
    lineValues: (i) => ({
      itemId: "ITEM1", itemName: "テスト品目", inputType: "MASTER", sourceOrderItemId: `SOI-${i}`,
      quantity: "1", unitPrice: "100", unitCode: "PCS", taxCategoryCode: "", itemMemo: "",
    }),
    countRows: async () => ({
      headers: (await db.select().from(schema.salesInvoices).where(eq(schema.salesInvoices.id, "SI-BULK-1"))).length,
      details: (await db.select().from(schema.salesInvoiceItems).where(eq(schema.salesInvoiceItems.salesInvoiceId, "SI-BULK-1"))).length,
    }),
  },
];

const quote = (v: string) => `"${v.replace(/"/g, '""')}"`;

// 見出し1行 + 明細 n 行のCSV(伝票は1件。明細の行ごとに伝票の見出しを繰り返す)
function buildCsv(doc: DocSpec, n: number): string {
  const lines = [doc.header.map(quote).join(",")];
  for (let i = 1; i <= n; i++) {
    const values = { ...doc.headerValues, ...doc.lineValues(i) };
    lines.push(doc.header.map((h) => quote(values[h] ?? "")).join(","));
  }
  return `${lines.join("\n")}\n`;
}

async function sessionCookie(): Promise<string> {
  await grantScreenPermissionsToRole("user", [...SALES_SCREEN_RESOURCES, ...PURCHASE_SCREEN_RESOURCES]);
  const token = await signSessionToken(
    {
      userId: "bulk-user",
      employeeNumber: "bulk-user",
      name: "テストユーザー",
      role: "user",
      deptName: "テスト部署",
      companyName: "テスト会社",
      isAuditEnabled: true,
    },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

// 各伝票のCSV取込(POST /bulk-register、ファイルは multipart の "file")
async function importCsv(doc: DocSpec, csvText: string): Promise<Response> {
  const formData = new FormData();
  formData.append("file", new File([csvText], "import.csv", { type: "text/csv" }));
  const ctx = createExecutionContext();
  const res = await doc.router.request(
    "/bulk-register",
    { method: "POST", headers: { Cookie: await sessionCookie() }, body: formData },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

// 成功(HTTP 200・success・行エラーなし)を確かめ、伝票1件と明細 expectedDetails 行を確かめる
async function expectImported(res: Response, doc: DocSpec, expectedDetails: number) {
  expect(res.status).toBe(200);
  const body = (await res.json()) as { success: boolean; message: string };
  expect(body.success).toBe(true);
  expect(body.message).not.toContain("行目");
  expect(await doc.countRows()).toEqual({ headers: 1, details: expectedDetails });
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  for (const t of [
    schema.salesInvoiceHistoryLogs, schema.salesInvoiceItems, schema.salesInvoices,
    schema.purchaseRecognitionHistoryLogs, schema.purchaseRecognitionItems, schema.purchaseRecognitions,
    schema.quoteHistoryLogs, schema.quoteItems, schema.quotes,
    schema.salesOrderHistoryLogs, schema.salesOrderItems, schema.salesOrders,
    schema.orderItems, schema.orders,
    schema.purchaseRequestItems, schema.purchaseRequests,
    schema.userRoles, schema.roles, schema.departments, schema.items, schema.accounts, schema.units,
    schema.partners, schema.users,
  ] as const) {
    await db.delete(t);
  }

  await db.insert(schema.users).values({
    id: "bulk-user",
    employeeNumber: "bulk-user",
    email: "bulk-user@example.com",
    name: "bulk-user",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "商品", ...audit });
  await db.insert(schema.items).values({ id: "ITEM1", name: "テスト品目", baseUnitCode: "PCS", accountCode: "ACC1", ...audit });
  await db.insert(schema.partners).values({ id: "CUST-1", name: "得意先", creditLimit: 0, ...audit });
  await db.insert(schema.partners).values({ id: "SUP-1", name: "仕入先", creditLimit: 0, ...audit });
  await db.insert(schema.departments).values({ surrogateId: "0031", id: "0031", name: "購買部", validFrom: now, ...audit });

  // 仕入・売上の取込が参照する発注・受注(明細は 120 行分。各明細の数量は 1)
  await db.insert(schema.salesOrders).values({ id: "SO-BULK", partnerId: "CUST-1", orderDate: now, status: "APPROVED", ...audit });
  await db.batch(
    ids.map((i) =>
      db.insert(schema.salesOrderItems).values({
        id: `SOI-${i}`, salesOrderId: "SO-BULK", itemId: "ITEM1", inputType: "MASTER",
        quantity: 1, unitPrice: 100, amount: 100, sortOrder: i, backorderedQuantity: 0,
      }) as never,
    ),
  );
  await db.insert(schema.orders).values({
    id: "PO-BULK", title: "仕入元の発注", partnerId: "SUP-1", orderDate: now, status: "APPROVED",
    totalAmount: 0, taxAmount: 0, ...audit,
  });
  await db.batch(
    ids.map((i) =>
      db.insert(schema.orderItems).values({
        id: `POI-${i}`, orderId: "PO-BULK", itemId: "ITEM1", itemName: "テスト品目", inputType: "MASTER",
        quantity: 1, unitPrice: 80, sortOrder: i,
      }) as never,
    ),
  );
});

describe("CSV取込: 明細の行数ごとの取込", () => {
  for (const doc of DOCS) {
    for (const n of SIZES) {
      it(`${doc.label}(${n}行): CSV取込が成功し、伝票1件と明細${n}行が保存される`, async () => {
        const res = await importCsv(doc, buildCsv(doc, n));
        await expectImported(res, doc, n);
      });
    }
  }
});

describe("CSV取込: 120行の下書きの再取込(上書き)", () => {
  for (const doc of DOCS) {
    describe(`${doc.label}(120行)`, () => {
      // 再取込の前に、同じCSVで1回目の取込を行う(1回目が失敗した場合はここで止まる)
      beforeEach(async () => {
        const first = await importCsv(doc, buildCsv(doc, MAX_N));
        expect(first.status).toBe(200);
      });

      it(`${doc.label}(120行): 同じCSVを再取込しても、伝票1件と明細120行のまま(240行にならない)`, async () => {
        const res = await importCsv(doc, buildCsv(doc, MAX_N));
        await expectImported(res, doc, MAX_N);
      });
    });
  }
});
