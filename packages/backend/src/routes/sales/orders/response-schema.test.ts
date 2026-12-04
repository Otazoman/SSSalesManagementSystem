import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { salesOrdersRouter as salesOrdersRouterBase } from "./index";
import {
  salesOrderListResponseSchema,
  salesOrderDetailResponseSchema,
} from "shared/sales/orders";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { grantAllDocumentTypesToEmailTargets } from "../../../../test/support/contact-document-types";
import { successMessageResponseSchema, successIdMessageResponseSchema } from "shared/validation/success-message";
import { bulkMailResponseSchema } from "shared/validation/bulk-mail";
import {
  salesOrderMessageWarningResponseSchema,
  salesOrderRetryBackorderResponseSchema,
  salesOrderBulkShipmentPlanResponseSchema,
  salesOrderBulkShipmentExecuteResponseSchema,
  salesOrderBackorderedItemsResponseSchema,
  salesOrderQuoteProgressResponseSchema,
  salesOrderShipmentProgressResponseSchema,
  salesOrderWarehouseStockResponseSchema,
  salesOrderItemReservationsResponseSchema,
} from "shared/sales/orders";

// TSK-019 段階D(テスト時の検査): 受注の実際の応答(一覧・詳細・登録)が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// メールの実際の送信(SMTP)だけを差し替える。送信の予約(mailDeliveryLogs への登録)は本物の処理で行う
vi.mock("../../../platform/mail/mailer", () => ({
  sendEmail: vi.fn(async () => {}),
}));

const salesOrdersRouter = asUserWithScreenPermissions(salesOrdersRouterBase, SALES_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-10T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.itemShipmentItems);
  await db.delete(schema.itemShipmentHeaders);
  await db.delete(schema.itemShipmentInstructionItems);
  await db.delete(schema.itemShipmentInstructions);
  await db.delete(schema.salesOrderItemReservations);
  await db.delete(schema.warehouseStockReservations);
  await db.delete(schema.stockTransactions);
  await db.delete(schema.stocks);
  await db.delete(schema.salesOrderAttachments);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.partnerContactDocumentTypes);
  await db.delete(schema.partnerContacts);
  await db.delete(schema.mailTemplateSettings);
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "emp001@example.com",
    name: "テスト",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({
    id: "P-1",
    name: "取引先1",
    type: "CUSTOMER",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await salesOrdersRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function registerOne() {
  const formData = new FormData();
  formData.append(
    "orderData",
    JSON.stringify({
      title: "事務用品受注",
      partnerId: "P-1",
      orderDate: "2026-12-01",
      items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, unitPrice: 500 }],
      attachments: [{ fileName: "注文書", storageType: "GOOGLE_DRIVE", externalUrl: "https://example.com/order" }],
    }),
  );
  const res = await call("/register", { method: "POST", body: formData });
  expect(res.status).toBe(200);
  return (await res.json()) as { id: string };
}

describe("受注の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / (配列)の応答は salesOrderListResponseSchema に合う(空・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(salesOrderListResponseSchema, await empty.json()).success).toBe(true);

    await registerOne();
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(salesOrderListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は salesOrderListResponseSchema に合う", async () => {
    await registerOne();
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(salesOrderListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id の応答(明細・添付・前受請求なし)は salesOrderDetailResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(1);
    expect(body.attachments).toHaveLength(1);
    expect(body.advanceBilling).toBeNull();
    expect(v.safeParse(salesOrderDetailResponseSchema, body).success).toBe(true);
  });
});

// 添付(R2保存と外部リンク)と前受請求(あり・なし)の応答が、厳密な定義(v.object)に合うことを確かめる。
describe("受注の添付・前受請求の応答が shared の定義に合う(検査フラグ on)", () => {
  it("R2 添付と外部 URL 添付がある受注の一覧・詳細は各スキーマに合う", async () => {
    const { id } = await registerOne();
    await db.insert(schema.salesOrderAttachments).values([
      { id: "SOA-R2", salesOrderId: id, fileName: "r2.pdf", storageType: "R2", attachmentR2Path: "sales-orders/SOA-R2/r2.pdf", fileType: "PDF", uploadedById: "EMP001", uploadedAt: now },
      { id: "SOA-EXT", salesOrderId: id, fileName: "link", storageType: "EXTERNAL_LINK", externalUrl: "https://example.com/o", fileType: "OTHER", uploadedById: "EMP001", uploadedAt: now },
    ]);
    const list = await call("/");
    expect(list.status).toBe(200);
    expect(v.safeParse(salesOrderListResponseSchema, await list.json()).success).toBe(true);

    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { attachments: { id: string; downloadUrl: string | null }[] };
    expect(body.attachments).toHaveLength(3);
    expect(body.attachments.find((a) => a.id === "SOA-R2")?.downloadUrl).toMatch(/\/api\/sales-orders\/download\//);
    expect(body.attachments.find((a) => a.id === "SOA-EXT")?.downloadUrl).toBe("https://example.com/o");
    expect(v.safeParse(salesOrderDetailResponseSchema, body).success).toBe(true);
  });

  it("前受請求がある受注(advanceBilling 非 null)の詳細は salesOrderDetailResponseSchema に合う", async () => {
    const { id } = await registerOne();
    await db.insert(schema.billingHeaders).values({
      id: "BH-ADV-1",
      partnerId: "P-1",
      billingDate: now,
      mode: "PER_TRANSACTION",
      status: "APPROVED",
      totalAmount: 5500,
      taxAmount: 500,
      reconciledAmount: 2000,
      reconciliationStatus: "PARTIALLY_RECONCILED",
      billingType: "ADVANCE",
      salesOrderId: id,
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.advanceBilling).toEqual({
      id: "BH-ADV-1",
      status: "APPROVED",
      totalAmount: 5500,
      reconciledAmount: 2000,
      reconciliationStatus: "PARTIALLY_RECONCILED",
    });
    expect(v.safeParse(salesOrderDetailResponseSchema, body).success).toBe(true);
  });

  it("前受請求がない受注(advanceBilling が null)の詳細は salesOrderDetailResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.advanceBilling).toBeNull();
    expect(v.safeParse(salesOrderDetailResponseSchema, body).success).toBe(true);
  });
});

// ---- 受注の残りの書き込み(段階D): 分岐ごとに、実際のエンドポイントの応答が shared の定義に合うことを確かめる ----

async function postJson(path: string, body: unknown) {
  return call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

async function csvUpload(path: string, csv: string) {
  const formData = new FormData();
  formData.append("file", new File([csv], "orders.csv", { type: "text/csv" }));
  return call(path, { method: "POST", body: formData });
}

// 受注の承認フロー(承認機能 ON の申請・変更申請・削除申請で必要)
async function seedOrderApprovalFlow() {
  await db.insert(schema.roles).values({ id: "approver_orders", name: "approver_orders", createdAt: now }).onConflictDoNothing();
  await db.insert(schema.approvalFlows).values({
    id: "flow_orders", name: "flow_orders", requestType: "sales_orders", minAmount: 0, maxAmount: 999999999, isActive: true,
  }).onConflictDoNothing();
  await db.insert(schema.approvalFlowSteps).values({
    id: "flow_orders-step-1", flowId: "flow_orders", stepOrder: 1, approverRoleId: "approver_orders",
  }).onConflictDoNothing();
}

async function setOrder(id: string, values: Partial<typeof schema.salesOrders.$inferInsert>) {
  await db.update(schema.salesOrders).set(values).where(eq(schema.salesOrders.id, id));
}

async function seedMailSetup(orderId: string) {
  await env.COMPANY_SETTINGS.put(
    "config",
    JSON.stringify({ smtp_host: "smtp.example.com", smtp_port: 587, site_url: "https://sms.example.com" }),
  );
  await db.insert(schema.mailTemplateSettings).values({
    id: "order_acknowledgement",
    name: "受注請書",
    subjectTemplate: "【御中】受注請書のご送付について",
    bodyTemplate: "{company_name} 本文",
    updatedAt: now,
    updatedBy: "user-001",
  });
  await db.insert(schema.partnerContacts).values({
    id: "PC-1",
    partnerId: "P-1",
    contactType: "PRIMARY",
    name: "担当者1",
    email: "contact1@example.com",
    isEmailTarget: true,
    status: "active",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await grantAllDocumentTypesToEmailTargets(env.DB);
  await db.insert(schema.salesOrderAttachments).values({
    id: `ATT-${orderId}`,
    salesOrderId: orderId,
    fileName: `受注請書_${orderId}.pdf`,
    storageType: "R2",
    attachmentR2Path: `orders/${orderId}/generated.pdf`,
    fileType: "PDF",
    uploadedById: "EMP001",
    uploadedAt: now,
  });
  await env.SALES_ORDERS_BUCKET.put(`orders/${orderId}/generated.pdf`, "dummy-pdf", {
    httpMetadata: { contentType: "application/pdf" },
  });
}

describe("受注の書き込みの応答が shared の定義に合う(検査フラグ on・段階D)", () => {
  it("POST /bulk-register(CSV取込)の応答は successMessageResponseSchema に合う", async () => {
    const csv = "id,partnerId,title,status,totalAmount,transactionType\nSO-CSV-1,P-1,CSV受注,DRAFT,1000,NORMAL\n";
    const res = await csvUpload("/bulk-register", csv);
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register(CSV取込)の「有効なデータが無い」の応答は successMessageResponseSchema に合う", async () => {
    const res = await csvUpload("/bulk-register", "");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: "同期する有効なデータがありませんでした" });
  });

  it("PUT /:id の応答(更新)は salesOrderMessageWarningResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const formData = new FormData();
    formData.append(
      "orderData",
      JSON.stringify({
        title: "事務用品受注(修正)",
        partnerId: "P-1",
        orderDate: "2026-12-01",
        items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 3, unitPrice: 500 }],
        attachments: [],
      }),
    );
    const res = await call(`/${id}`, { method: "PUT", body: formData });
    expect(res.status).toBe(200);
    expect(v.safeParse(salesOrderMessageWarningResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id(下書きの直接削除)の応答は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/submit-for-approval(承認機能 OFF で確定)の応答は salesOrderMessageWarningResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await postJson(`/${id}/submit-for-approval`, {});
    expect(res.status).toBe(200);
    expect(v.safeParse(salesOrderMessageWarningResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/submit-update(確定済みの変更申請)の応答は salesOrderMessageWarningResponseSchema に合う", async () => {
    const { id } = await registerOne();
    await setOrder(id, { status: "APPROVED" });
    await seedOrderApprovalFlow();
    const res = await postJson(`/${id}/submit-update`, {
      header: { title: "事務用品受注(変更)", partnerId: "P-1", orderDate: "2026-12-01", totalAmount: 1500, taxAmount: 150 },
      items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 3, unitPrice: 500, amount: 1500, inputType: "MASTER", sortOrder: 0 }],
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(salesOrderMessageWarningResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/advance-billing(前受の受注から前受請求)の応答は successIdMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    await setOrder(id, { status: "APPROVED", transactionType: "ADVANCE" });
    const res = await postJson(`/${id}/advance-billing`, {});
    expect(res.status).toBe(200);
    expect(v.safeParse(successIdMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/retry-backorder の応答は、引当不足が無い時と解消されない時の両方で salesOrderRetryBackorderResponseSchema に合う", async () => {
    const { id } = await registerOne();
    await setOrder(id, { status: "APPROVED" });
    const none = await postJson(`/${id}/retry-backorder`, {});
    expect(none.status).toBe(200);
    expect(v.safeParse(salesOrderRetryBackorderResponseSchema, await none.json()).success).toBe(true);

    // 引当不足(バックオーダー)があるが、在庫が無いので解消されない
    await db.update(schema.salesOrderItems).set({ backorderedQuantity: 2 }).where(eq(schema.salesOrderItems.salesOrderId, id));
    const still = await postJson(`/${id}/retry-backorder`, {});
    expect(still.status).toBe(200);
    const body = await still.json();
    expect(v.safeParse(salesOrderRetryBackorderResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ resolvedCount: 0 });
  });

  it("POST /:id/request-deletion: 下書きは直接削除、確定済みは削除申請の応答が successMessageResponseSchema に合う", async () => {
    const draft = await registerOne();
    const direct = await call(`/${draft.id}/request-deletion`, { method: "POST" });
    expect(direct.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await direct.json()).success).toBe(true);

    const approved = await registerOne();
    await setOrder(approved.id, { status: "APPROVED" });
    await seedOrderApprovalFlow();
    const requested = await call(`/${approved.id}/request-deletion`, { method: "POST" });
    expect(requested.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await requested.json()).success).toBe(true);
  });

  it("POST /bulk-send-email の応答(PDF 未発行の件と送信予約の件)は bulkMailResponseSchema に合う", async () => {
    const { id } = await registerOne();
    await setOrder(id, { status: "APPROVED" });
    await seedMailSetup(id);
    const res = await postJson("/bulk-send-email", { orderIds: [id, "SO-NOPE-X"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(bulkMailResponseSchema, body).success).toBe(true);
  });

  it("POST /download-request/:id/:attachmentId の応答(OTP送信受付)は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    await setOrder(id, { status: "APPROVED" });
    await seedMailSetup(id);
    const res = await postJson(`/download-request/${id}/ATT-${id}`, { email: "contact1@example.com" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/send-email の応答(送信予約)は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    await setOrder(id, { status: "APPROVED" });
    await seedMailSetup(id);
    const res = await postJson(`/${id}/send-email`, { recipientEmail: "contact1@example.com" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

// 一括出荷指示・出庫の作成(計画・実行)。在庫の場所が1件だけ(出庫)、外部倉庫の予約(出荷指示)、候補が無い(手作業)の各分岐を通す
describe("一括出荷(計画・作成)の応答が shared の定義に合う(検査フラグ on・段階D)", () => {
  beforeEach(async () => {
    await db.insert(schema.units).values({ code: "PCS", name: "個", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.items).values({ id: "ITEM1", name: "テスト品目", baseUnitCode: "PCS", accountCode: "ACC1", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.warehouses).values([
      { id: "WH1", name: "本社倉庫", warehouseType: "INTERNAL", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
      { id: "WH2", name: "外部倉庫", warehouseType: "EXTERNAL", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
    ]);
    await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "A-1", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.stocks).values({
      id: "STOCK-1", itemId: "ITEM1", warehouseId: "WH1", locationId: "LOC1", lotNumber: "NONE", accountCode: "ACC1",
      qualityStatus: "NORMAL", quantity: 20, updatedAt: now,
    });
  });

  async function seedOrderWithItem(id: string, itemId: string) {
    await db.insert(schema.salesOrders).values({
      id, partnerId: "P-1", orderDate: now, status: "APPROVED", totalAmount: 0, taxAmount: 0,
      createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now,
    });
    await db.insert(schema.salesOrderItems).values({
      id: `${id}-I`, salesOrderId: id, itemId, itemName: "テスト品目", inputType: "MASTER", quantity: 5, unitPrice: 100, amount: 500, sortOrder: 0,
    });
  }

  it("計画・作成の応答は、出荷指示(外部倉庫の予約)・出庫(本社の1候補)・手作業(候補なし)の各分岐で各スキーマに合う", async () => {
    await seedOrderWithItem("SO-EXT", "ITEM1");
    await seedOrderWithItem("SO-INT", "ITEM1");
    await seedOrderWithItem("SO-MANUAL", "ITEM-NOPE");
    await db.insert(schema.salesOrderItemReservations).values({
      id: "RES-EXT", salesOrderItemId: "SO-EXT-I", warehouseId: "WH2", reservedQuantity: 5, createdAt: now, updatedAt: now,
    });
    const ids = ["SO-EXT", "SO-INT", "SO-MANUAL"];

    const plan = await postJson("/bulk-shipment-plan", { orderIds: ids });
    expect(plan.status).toBe(200);
    const planBody = await plan.json();
    expect(v.safeParse(salesOrderBulkShipmentPlanResponseSchema, planBody).success).toBe(true);
    const byId = (id: string) => (planBody as { results: { orderId: string }[] }).results.find((r) => r.orderId === id) as any;
    expect(byId("SO-EXT").instruction).not.toBeNull();
    expect(byId("SO-INT").shipment).not.toBeNull();
    expect(byId("SO-MANUAL").manualItems).toHaveLength(1);

    const exec = await postJson("/bulk-shipment-execute", { orderIds: ids });
    expect(exec.status).toBe(200);
    const execBody = await exec.json();
    expect(v.safeParse(salesOrderBulkShipmentExecuteResponseSchema, execBody).success).toBe(true);
  });
});

// 受注の参照系 GET(段階D): 欠品・見積の進捗・出荷の進捗・倉庫別在庫・引当の一覧が、shared の定義に合うことを確かめる
describe("受注の参照系 GET の応答が shared の定義に合う(検査フラグ on・段階D)", () => {
  beforeEach(async () => {
    await db.insert(schema.units).values({ code: "PCS", name: "個", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.items).values({ id: "ITEM1", name: "テスト品目", baseUnitCode: "PCS", accountCode: "ACC1", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.warehouses).values([
      { id: "WH1", name: "本社倉庫", warehouseType: "INTERNAL", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
    ]);
    await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "A-1", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.stocks).values({
      id: "STOCK-1", itemId: "ITEM1", warehouseId: "WH1", locationId: "LOC1", lotNumber: "NONE", accountCode: "ACC1",
      qualityStatus: "NORMAL", quantity: 20, updatedAt: now,
    });
    await db.insert(schema.quotes).values({
      id: "Q-1", partnerId: "P-1", quoteDate: now, status: "APPROVED", totalAmount: 500, taxAmount: 0,
      createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now,
    });
    await db.insert(schema.quoteItems).values({
      id: "QI-1", quoteId: "Q-1", itemId: "ITEM1", itemName: "テスト品目", inputType: "MASTER", quantity: 5, unitPrice: 100, amount: 500, sortOrder: 0,
    });
    await db.insert(schema.salesOrders).values({
      id: "SO-A", partnerId: "P-1", orderDate: now, status: "APPROVED", totalAmount: 500, taxAmount: 0,
      createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now,
    });
    await db.insert(schema.salesOrderItems).values({
      id: "SO-A-I", salesOrderId: "SO-A", itemId: "ITEM1", itemName: "テスト品目", inputType: "MASTER",
      quantity: 5, unitPrice: 100, amount: 500, sortOrder: 0, backorderedQuantity: 2,
    });
    await db.insert(schema.salesOrderItemReservations).values({
      id: "RES-A", salesOrderItemId: "SO-A-I", warehouseId: "WH1", reservedQuantity: 3, createdAt: now, updatedAt: now,
    });
  });

  it("GET /backordered-items(欠品明細)は salesOrderBackorderedItemsResponseSchema に合い、1件返る", async () => {
    const res = await call("/backordered-items");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(salesOrderBackorderedItemsResponseSchema, body).success).toBe(true);
  });

  it("GET /quote-progress/:quoteId(見積明細の受注済み数量)は salesOrderQuoteProgressResponseSchema に合う", async () => {
    const res = await call("/quote-progress/Q-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(salesOrderQuoteProgressResponseSchema, body).success).toBe(true);
  });

  it("GET /:id/shipment-progress(受注明細の出荷進捗・倉庫別引当)は salesOrderShipmentProgressResponseSchema に合う", async () => {
    const res = await call("/SO-A/shipment-progress");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { reservations: unknown[] }[];
    expect(body).toHaveLength(1);
    expect(body[0].reservations).toHaveLength(1);
    expect(v.safeParse(salesOrderShipmentProgressResponseSchema, body).success).toBe(true);
  });

  it("GET /warehouse-stock/:itemId(倉庫別の利用可能在庫)は salesOrderWarehouseStockResponseSchema に合う", async () => {
    const res = await call("/warehouse-stock/ITEM1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(salesOrderWarehouseStockResponseSchema, body).success).toBe(true);
  });

  it("GET /reservations/:itemId(品目を引き当てている受注)は salesOrderItemReservationsResponseSchema に合う", async () => {
    const res = await call("/reservations/ITEM1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(salesOrderItemReservationsResponseSchema, body).success).toBe(true);
  });
});
