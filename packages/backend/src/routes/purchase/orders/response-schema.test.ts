import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { purchaseOrdersRouter as purchaseOrdersRouterBase } from "./index";
import {
  purchaseOrderListResponseSchema,
  purchaseOrderDetailSchema,
  registerPurchaseOrderResponseSchema,
} from "shared/purchase/orders";
import * as v from "valibot";
import { eq } from "drizzle-orm";
import { successMessageResponseSchema, successIdMessageResponseSchema } from "shared/validation/success-message";
import { bulkMailResponseSchema } from "shared/validation/bulk-mail";
import { purchaseOrderDirectShipmentResponseSchema, purchaseOrderReceiptProgressResponseSchema } from "shared/purchase/orders";
import { grantAllDocumentTypesToEmailTargets } from "../../../../test/support/contact-document-types";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// 段階D(documents): 発注の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// メールの実際の送信(SMTP)だけを差し替える。送信の予約(mailDeliveryLogs への登録)は本物の処理で行う
vi.mock("../../../platform/mail/mailer", () => ({
  sendEmail: vi.fn(async () => {}),
}));

const router = asUserWithScreenPermissions(purchaseOrdersRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date();

beforeEach(async () => {
  // 子から順に消す(段階D の書き込みの分岐で、支払・在庫・受注・承認の行を作るため)
  await db.delete(schema.paymentDisbursements);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.itemShipmentItems);
  await db.delete(schema.itemShipmentHeaders);
  await db.delete(schema.itemReceiptItems);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.stockTransactions);
  await db.delete(schema.stocks);
  await db.delete(schema.salesOrderItemReservations);
  await db.delete(schema.warehouseStockReservations);
  await db.delete(schema.orderAttachments);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.salesOrderHistoryLogs);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.partnerContactDocumentTypes);
  await db.delete(schema.partnerContacts);
  await db.delete(schema.mailTemplateSettings);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  const now = new Date();
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  // 発注は取引先(partnerId)必須のため、登録・修正のフィクスチャで使う取引先
  await db.insert(schema.partners).values({
    id: "SUP-DEFAULT",
    name: "取引先SUP-DEFAULT",
    creditLimit: 0,
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await router.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function registerOne() {
  const formData = new FormData();
  formData.append(
    "orderData",
    JSON.stringify({
      title: "事務用品発注",
      partnerId: "SUP-DEFAULT",
      orderDate: "2026-12-01",
      items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, unitPrice: 500 }],
      attachments: [{ fileName: "注文書", storageType: "GOOGLE_DRIVE", externalUrl: "https://example.com/order" }],
    }),
  );
  const res = await call("/register", { method: "POST", body: formData });
  expect(res.status).toBe(200);
  return (await res.json()) as { id: string; success: boolean };
}

describe("発注の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerPurchaseOrderResponseSchema に合う", async () => {
    const body = await registerOne();
    expect(v.safeParse(registerPurchaseOrderResponseSchema, body).success).toBe(true);
  });

  it("GET / (配列)の応答は purchaseOrderListResponseSchema に合う(空・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(purchaseOrderListResponseSchema, await empty.json()).success).toBe(true);

    await registerOne();
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(purchaseOrderListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は purchaseOrderListResponseSchema に合う", async () => {
    await registerOne();
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(purchaseOrderListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id の応答(明細・添付・前払の支払なし)は purchaseOrderDetailSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(1);
    expect(body.attachments).toHaveLength(1);
    expect(body.advancePayment).toBeNull();
    expect(v.safeParse(purchaseOrderDetailSchema, body).success).toBe(true);
  });
});

// 段階D: 発注の書き込み API の応答を、検査フラグ on で確かめる(CSV取込・修正・納期・削除・承認申請・削除申請・直送完了・前払の支払・メール・OTP)
describe("発注の書き込みの応答が shared の定義に合う(検査フラグ on)", () => {
  const stamp = { createdBy: "system", createdAt: now, updatedBy: "system", updatedAt: now };

  async function registerWithPartner(partnerId: string): Promise<string> {
    const formData = new FormData();
    formData.append(
      "orderData",
      JSON.stringify({
        title: "事務用品発注(取引先つき)",
        partnerId,
        orderDate: "2026-12-01",
        items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, unitPrice: 500 }],
      }),
    );
    const res = await call("/register", { method: "POST", body: formData });
    expect(res.status).toBe(200);
    return ((await res.json()) as { id: string }).id;
  }

  async function seedPartner(id: string) {
    await db.insert(schema.partners).values({ id, name: `取引先${id}`, creditLimit: 0, ...stamp });
  }

  async function seedOrderRow(id: string, values: Partial<typeof schema.orders.$inferInsert> = {}) {
    await db.insert(schema.orders).values({
      id,
      title: `発注${id}`,
      orderDate: now,
      status: "APPROVED",
      totalAmount: 1000,
      taxAmount: 0,
      ...stamp,
      ...values,
    });
  }

  it("POST /bulk-register(CSV取込)の応答は successMessageResponseSchema に合う", async () => {
    await db.insert(schema.units).values({ code: "PCS", name: "個", ...stamp });
    await db.insert(schema.items).values({ id: "ITEM-1", name: "品目1", baseUnitCode: "PCS", ...stamp });
    const csvHeader = "id,partnerId,title,orderDate,status,totalAmount,memo,itemId,quantity,unitPrice,itemMemo";
    const csvRow = "PO-CSV-RS-1,SUP-DEFAULT,インポート確認,,DRAFT,3000,,ITEM-1,3,1000,";
    const formData = new FormData();
    formData.append("file", new File([`${csvHeader}\n${csvRow}\n`], "orders.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: formData });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /:id(修正)の応答は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const formData = new FormData();
    formData.append(
      "orderData",
      JSON.stringify({
        title: "事務用品発注(修正)",
        partnerId: "SUP-DEFAULT",
        orderDate: "2026-12-01",
        items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 5, unitPrice: 500 }],
      }),
    );
    const res = await call(`/${id}`, { method: "PUT", body: formData });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /:id/delivery-dates(納期のみ更新)の応答は successMessageResponseSchema に合う", async () => {
    await seedOrderRow("PO-DD-1");
    await db.insert(schema.orderItems).values({
      id: "POI-DD-1",
      orderId: "PO-DD-1",
      itemId: "ITEM-1",
      itemName: "品目1",
      quantity: 1,
      unitPrice: 1000,
      sortOrder: 0,
      requestedDeliveryDate: "2026-11-01",
    });
    const res = await call("/PO-DD-1/delivery-dates", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ id: "POI-DD-1", requestedDeliveryDate: "2026-11-01", answeredDeliveryDate: "2026-11-10" }] }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/submit-for-approval(承認機能 OFF で直接確定)の応答は successMessageResponseSchema に合う", async () => {
    await seedPartner("SUP-S1");
    const id = await registerWithPartner("SUP-S1");
    const res = await call(`/${id}/submit-for-approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/request-deletion(未申請の下書きの直接削除)の応答は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}/request-deletion`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id(削除)の応答は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  // ---- 直送完了(承認 OFF / ON)。直送の発注 PO-1 は受注 SO-1 の明細 SOI-1 から作る(直送完了の既存テストと同じ形)
  async function seedDirectShipment(withApprovalFlow: boolean) {
    await db.insert(schema.units).values({ code: "PCS", name: "個", ...stamp });
    await db.insert(schema.accounts).values({ code: "ACC1", name: "商品", ...stamp });
    await db.insert(schema.items).values({ id: "ITEM1", name: "テスト品目", baseUnitCode: "PCS", accountCode: "ACC1", ...stamp });
    await seedPartner("CUST-1");
    await seedPartner("SUP-1");
    await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...stamp });
    await db.insert(schema.salesOrders).values({ id: "SO-1", partnerId: "CUST-1", orderDate: now, status: "APPROVED", ...stamp });
    await db.insert(schema.salesOrderItems).values({
      id: "SOI-1",
      salesOrderId: "SO-1",
      itemId: "ITEM1",
      inputType: "MASTER",
      quantity: 5,
      unitPrice: 100,
      amount: 500,
      sortOrder: 0,
      backorderedQuantity: 3,
    });
    await db.insert(schema.warehouseStockReservations).values({ itemId: "ITEM1", warehouseId: "WH1", reservedQuantity: 2, updatedAt: now });
    await db.insert(schema.salesOrderItemReservations).values({
      id: "RES-1",
      salesOrderItemId: "SOI-1",
      warehouseId: "WH1",
      reservedQuantity: 2,
      createdAt: now,
      updatedAt: now,
    });
    await seedOrderRow("PO-1", {
      title: "直送の発注",
      partnerId: "SUP-1",
      isDirectShipment: true,
      directSalesOrderId: "SO-1",
      totalAmount: 0,
    });
    await db.insert(schema.orderItems).values({
      id: "POI-1",
      orderId: "PO-1",
      itemId: "ITEM1",
      itemName: "テスト品目",
      inputType: "MASTER",
      quantity: 5,
      unitPrice: 80,
      sortOrder: 0,
      salesOrderItemId: "SOI-1",
    });
    if (withApprovalFlow) {
      await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
      await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", createdAt: now, updatedAt: now });
      await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
      for (const menu of ["inventory_receiving", "inventory_shipping"]) {
        await db.insert(schema.approvalFlows).values({ id: `flow-${menu}`, name: `flow-${menu}`, requestType: menu, minAmount: 0, maxAmount: 999999999, isActive: true });
        await db.insert(schema.approvalFlowSteps).values({ id: `flow-${menu}-step-1`, flowId: `flow-${menu}`, stepOrder: 1, approverRoleId: "approver_role" });
      }
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_receiving_approval_enabled: true }));
    }
  }

  it("POST /:id/direct-shipment-completion(承認 OFF で入庫・出庫を確定)の応答は purchaseOrderDirectShipmentResponseSchema に合う", async () => {
    await seedDirectShipment(false);
    const res = await call("/PO-1/direct-shipment-completion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ completedDate: "2026-11-08", items: [{ orderItemId: "POI-1", quantity: 4 }] }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(purchaseOrderDirectShipmentResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: expect.stringContaining("直送完了(入庫・出庫)を確定しました") });
  });

  it("POST /:id/direct-shipment-completion(承認 ON で承認を申請)の応答は purchaseOrderDirectShipmentResponseSchema に合う", async () => {
    await seedDirectShipment(true);
    const res = await call("/PO-1/direct-shipment-completion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ completedDate: "2026-11-08", items: [{ orderItemId: "POI-1", quantity: 5 }] }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(purchaseOrderDirectShipmentResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: expect.stringContaining("直送完了の承認を申請しました") });
  });

  // ---- 前払の発注から前払の支払を作る
  it("POST /:id/advance-payment(前払の支払を作成)の応答は successIdMessageResponseSchema に合う", async () => {
    await seedPartner("SUP-ADV");
    await seedOrderRow("PO-ADV-1", { partnerId: "SUP-ADV", transactionType: "ADVANCE", totalAmount: 10000, status: "APPROVED" });
    const res = await call("/PO-ADV-1/advance-payment", { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successIdMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ id: expect.any(String) });
  });

  // ---- メール(送信の予約は本物の処理、SMTP の送信だけを mailer でない所で差し替え)
  async function seedMailSetup() {
    await env.COMPANY_SETTINGS.put(
      "config",
      JSON.stringify({ smtp_host: "smtp.example.com", smtp_port: 587, site_url: "https://sms.example.com" }),
    );
    await db.insert(schema.mailTemplateSettings).values({
      id: "purchase_order",
      name: "発注書",
      subjectTemplate: "【御中】発注書のご送付について",
      bodyTemplate: "{company_name} 本文",
      updatedAt: now,
      updatedBy: "user-001",
    });
    await seedPartner("SUP-MAIL");
    await seedPartner("SUP-NOMAIL");
    await db.insert(schema.partnerContacts).values({
      id: "PC-M1",
      partnerId: "SUP-MAIL",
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
  }

  async function seedPdfAttachment(orderId: string, attachmentId: string) {
    await db.insert(schema.orderAttachments).values({
      id: attachmentId,
      orderId,
      fileName: `発注書_${orderId}.pdf`,
      attachmentR2Path: `purchase-orders/${orderId}/generated.pdf`,
      fileType: "PDF",
      uploadedById: "EMP001",
      uploadedAt: now,
      storageType: "R2",
    });
  }

  it("POST /bulk-send-email(PDF 未発行・担当者なし・送信予約の各件を含む)の応答は bulkMailResponseSchema に合う", async () => {
    await seedMailSetup();
    await seedOrderRow("PO-MAIL-OK", { partnerId: "SUP-MAIL" });
    await seedPdfAttachment("PO-MAIL-OK", "OA-MAIL-OK");
    await seedOrderRow("PO-MAIL-NOPDF", { partnerId: "SUP-MAIL" });
    await seedOrderRow("PO-MAIL-NOCONTACT", { partnerId: "SUP-NOMAIL" });
    await seedPdfAttachment("PO-MAIL-NOCONTACT", "OA-MAIL-NC");
    const res = await call("/bulk-send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderIds: ["PO-MAIL-OK", "PO-MAIL-NOPDF", "PO-MAIL-NOCONTACT"] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { results: { id: string; status: string }[] };
    expect(v.safeParse(bulkMailResponseSchema, body).success).toBe(true);
    expect(body.results.find((r) => r.id === "PO-MAIL-OK")?.status).toBe("PENDING");
    expect(body.results.find((r) => r.id === "PO-MAIL-NOPDF")?.status).toBe("FAILED");
    expect(body.results.find((r) => r.id === "PO-MAIL-NOCONTACT")?.status).toBe("FAILED");
  });

  it("POST /:id/send-email(個別の送信予約)の応答は successMessageResponseSchema に合う", async () => {
    await seedMailSetup();
    await seedOrderRow("PO-SEND-1", { partnerId: "SUP-MAIL" });
    await seedPdfAttachment("PO-SEND-1", "OA-SEND-1");
    const res = await call("/PO-SEND-1/send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipientEmail: "contact1@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /download-request/:id/:attachmentId(OTP の送信受付)の応答は successMessageResponseSchema に合う", async () => {
    await seedMailSetup();
    await seedOrderRow("PO-OTP-1", { partnerId: "SUP-MAIL" });
    await seedPdfAttachment("PO-OTP-1", "OA-OTP-1");
    const res = await call("/download-request/PO-OTP-1/OA-OTP-1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "contact1@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("発注の承認申請(承認 ON)の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /:id/submit-for-approval(承認 ON で承認を申請)の応答は successMessageResponseSchema に合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_order_approval_enabled: true }));
    await db.insert(schema.partners).values({ id: "SUP-AP", name: "取引先SUP-AP", creditLimit: 0, createdBy: "system", createdAt: now, updatedBy: "system", updatedAt: now });
    await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
    await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", isActive: true, createdAt: now, updatedAt: now });
    await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
    await db.insert(schema.approvalFlows).values({ id: "flow-purchase_orders", name: "flow-purchase_orders", requestType: "purchase_orders", minAmount: 0, maxAmount: 999999999, isActive: true });
    await db.insert(schema.approvalFlowSteps).values({ id: "flow-purchase_orders-step-1", flowId: "flow-purchase_orders", stepOrder: 1, approverRoleId: "approver_role" });
    // 承認機能が ON の時は、承認済みの購買申請を選んで発注を作る必要があるため、下書きの発注を直接置く
    await db.insert(schema.orders).values({ id: "PO-AP-1", title: "発注PO-AP-1", partnerId: "SUP-AP", orderDate: now, status: "DRAFT", totalAmount: 1000, taxAmount: 0, createdBy: "system", createdAt: now, updatedBy: "system", updatedAt: now });
    const id = "PO-AP-1";
    const res = await call(`/${id}/submit-for-approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: "発注の承認を申請しました" });
  });
});

describe("発注明細の入荷進捗の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET /:id/receipt-progress の応答は purchaseOrderReceiptProgressResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}/receipt-progress`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(purchaseOrderReceiptProgressResponseSchema, body).success).toBe(true);
  });
});

describe("発注の削除申請(承認 ON・承認済みの発注)の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /:id/request-deletion(承認 ON で削除を申請)の応答は successMessageResponseSchema に合う", async () => {
    await db.insert(schema.partners).values({ id: "SUP-DEL", name: "取引先SUP-DEL", creditLimit: 0, createdBy: "system", createdAt: now, updatedBy: "system", updatedAt: now });
    await db.insert(schema.orders).values({ id: "PO-DEL-AP", title: "承認済みの発注", partnerId: "SUP-DEL", orderDate: now, status: "APPROVED", totalAmount: 1000, taxAmount: 0, createdBy: "system", createdAt: now, updatedBy: "system", updatedAt: now });
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_order_approval_enabled: true }));
    await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
    await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", isActive: true, createdAt: now, updatedAt: now });
    await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
    await db.insert(schema.approvalFlows).values({ id: "flow-purchase_orders", name: "flow-purchase_orders", requestType: "purchase_orders", minAmount: 0, maxAmount: 999999999, isActive: true });
    await db.insert(schema.approvalFlowSteps).values({ id: "flow-purchase_orders-step-1", flowId: "flow-purchase_orders", stepOrder: 1, approverRoleId: "approver_role" });
    const res = await call("/PO-DEL-AP/request-deletion", { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: "発注の削除を申請しました" });
  });
});
