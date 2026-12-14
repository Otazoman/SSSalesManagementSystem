import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema";
import { createTestRequestScope } from "../platform/http/request-scope.test-helper";
import { QuoteRepository } from "./sales/quotes/quote.repository";
import { QuoteQueryService } from "./sales/quotes/quote-query.service";
import { SalesOrderRepository } from "./sales/orders/sales-order.repository";
import { SalesOrderQueryService } from "./sales/orders/sales-order-query.service";
import { SalesInvoiceRepository } from "./sales/invoices/sales-invoice.repository";
import { SalesInvoiceQueryService } from "./sales/invoices/sales-invoice-query.service";
import { PurchaseRequisitionRepository } from "./purchase/requisitions/purchase-requisition.repository";
import { PurchaseRequisitionQueryService } from "./purchase/requisitions/purchase-requisition-query.service";
import { PurchaseOrderRepository } from "./purchase/orders/purchase-order.repository";
import { PurchaseOrderQueryService } from "./purchase/orders/purchase-order-query.service";
import { PurchaseRecognitionRepository } from "./purchase/recognitions/purchase-recognition.repository";
import { PurchaseRecognitionQueryService } from "./purchase/recognitions/purchase-recognition-query.service";

// BUG-158: 承認済みの伝票に変更申請(UPDATE)が承認待ちのとき、一覧・詳細に hasPendingUpdateRequest を付ける。
// 6種類(見積・受注・売上・購買申請・発注・仕入)それぞれの query service を、実 D1 で直接確かめる。
const db = drizzle(env.DB, { schema });
const now = new Date("2026-12-01T00:00:00Z");
const scope = createTestRequestScope(env);

// 伝票1件分の seed と、一覧・詳細の呼び出しをまとめた表
type Lister = Array<{ id: string; hasPendingUpdateRequest: boolean }>;
type DocumentCase = {
  name: string;
  targetType: string;
  seed: (id: string) => Promise<void>;
  list: () => Promise<Lister>;
  detail: (id: string) => Promise<{ hasPendingUpdateRequest: boolean } | null>;
};

const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

const CASES: DocumentCase[] = [
  {
    name: "見積",
    targetType: "sales_quotes",
    seed: async (id) => {
      await db.insert(schema.quotes).values({ id, partnerId: "P-1", quoteDate: now, status: "APPROVED", totalAmount: 1000, taxAmount: 100, ...audit });
    },
    list: () => new QuoteQueryService(new QuoteRepository(env.DB), scope).searchQuotes({}),
    detail: (id) => new QuoteQueryService(new QuoteRepository(env.DB), scope).getQuoteDetail(id),
  },
  {
    name: "受注",
    targetType: "sales_orders",
    seed: async (id) => {
      await db.insert(schema.salesOrders).values({ id, partnerId: "P-1", orderDate: now, status: "APPROVED", totalAmount: 1000, taxAmount: 100, ...audit });
    },
    list: () => new SalesOrderQueryService(new SalesOrderRepository(env.DB), scope).searchOrders({}),
    detail: (id) => new SalesOrderQueryService(new SalesOrderRepository(env.DB), scope).getOrderDetail(id),
  },
  {
    name: "売上",
    targetType: "sales_invoices",
    seed: async (id) => {
      await db.insert(schema.salesInvoices).values({ id, partnerId: "P-1", invoiceDate: now, status: "APPROVED", documentType: "SALE", totalAmount: 1000, taxAmount: 100, ...audit });
    },
    list: () => new SalesInvoiceQueryService(new SalesInvoiceRepository(env.DB), scope).searchInvoices({}),
    detail: (id) => new SalesInvoiceQueryService(new SalesInvoiceRepository(env.DB), scope).getInvoiceDetail(id),
  },
  {
    name: "購買申請",
    targetType: "purchase_requisitions",
    seed: async (id) => {
      await db.insert(schema.purchaseRequests).values({ id, title: `購買申請${id}`, departmentSurrogateId: "dept-a", applicantId: "EMP001", requestType: "CONSUMABLE", status: "APPROVED", totalAmount: 1000, ...audit });
    },
    list: () => new PurchaseRequisitionQueryService(new PurchaseRequisitionRepository(env.DB), scope).searchRequisitions({}),
    detail: (id) => new PurchaseRequisitionQueryService(new PurchaseRequisitionRepository(env.DB), scope).getRequisitionDetail(id),
  },
  {
    name: "発注",
    targetType: "purchase_orders",
    seed: async (id) => {
      await db.insert(schema.orders).values({ id, title: `発注${id}`, partnerId: "P-1", orderDate: now, status: "APPROVED", totalAmount: 1000, taxAmount: 100, ...audit });
    },
    list: () => new PurchaseOrderQueryService(new PurchaseOrderRepository(env.DB), scope).searchOrders({}),
    detail: (id) => new PurchaseOrderQueryService(new PurchaseOrderRepository(env.DB), scope).getOrderDetail(id),
  },
  {
    name: "仕入",
    targetType: "purchase_recognitions",
    seed: async (id) => {
      await db.insert(schema.purchaseRecognitions).values({ id, partnerId: "P-1", recognitionDate: now, status: "APPROVED", totalAmount: 1000, taxAmount: 100, ...audit });
    },
    list: () => new PurchaseRecognitionQueryService(new PurchaseRecognitionRepository(env.DB), scope).searchRecognitions({}),
    detail: (id) => new PurchaseRecognitionQueryService(new PurchaseRecognitionRepository(env.DB), scope).getRecognitionDetail(id),
  },
];

beforeEach(async () => {
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.salesInvoiceAttachments);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.purchaseRecognitionAttachments);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.orderAttachments);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.purchaseRequestItems);
  await db.delete(schema.purchaseRequests);
  await db.delete(schema.quoteAttachments);
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.departments);
  await db.delete(schema.partners);
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
  await db.insert(schema.departments).values({ surrogateId: "dept-a", id: "D001", name: "資材部", validFrom: now, ...audit });
});

async function seedRequest(id: string, targetType: string, targetId: string, requestType: string, status: string) {
  await db.insert(schema.masterApprovalRequests).values({
    id,
    targetType,
    targetId,
    requestType,
    status,
    applicantId: "EMP001",
    createdAt: now,
    updatedAt: now,
  });
}

describe.each(CASES)("$name の一覧・詳細の hasPendingUpdateRequest(BUG-158)", ({ targetType, seed, list, detail }) => {
  it("承認待ちの変更申請(UPDATE・PENDING)がある伝票は true になる", async () => {
    await seed("DOC-PENDING");
    await seedRequest("AR-1", targetType, "DOC-PENDING", "UPDATE", "PENDING");

    const rows = await list();
    expect(rows.find((r) => r.id === "DOC-PENDING")?.hasPendingUpdateRequest).toBe(true);
    expect((await detail("DOC-PENDING"))?.hasPendingUpdateRequest).toBe(true);
  });

  it("差戻しの変更申請・承認待ちの新規申請だけ・申請なしは false になる", async () => {
    await seed("DOC-REMANDED");
    await seed("DOC-REGISTER");
    await seed("DOC-NONE");
    await seedRequest("AR-2", targetType, "DOC-REMANDED", "UPDATE", "REMANDED");
    await seedRequest("AR-3", targetType, "DOC-REGISTER", "REGISTER", "PENDING");

    const rows = await list();
    expect(rows.map((r) => r.id).sort()).toEqual(["DOC-NONE", "DOC-REGISTER", "DOC-REMANDED"]);
    for (const row of rows) expect(row.hasPendingUpdateRequest).toBe(false);
    for (const id of ["DOC-REMANDED", "DOC-REGISTER", "DOC-NONE"]) {
      expect((await detail(id))?.hasPendingUpdateRequest).toBe(false);
    }
  });
});
