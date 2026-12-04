import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { salesInvoicesRouter as salesInvoicesRouterBase } from "./index";
import { salesInvoiceListResponseSchema, salesInvoiceDetailSchema, salesInvoiceOrderProgressResponseSchema } from "shared/sales/invoices";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { grantAllDocumentTypesToEmailTargets } from "../../../../test/support/contact-document-types";
import { successMessageResponseSchema, successIdMessageResponseSchema } from "shared/validation/success-message";
import { bulkMailResponseSchema } from "shared/validation/bulk-mail";

// メールの実際の送信(SMTP)だけを差し替える。送信の予約(mailDeliveryLogs への登録)は本物の処理で行う
vi.mock("../../../platform/mail/mailer", () => ({
  sendEmail: vi.fn(async () => {}),
}));

// TSK-019 段階D(テスト時の検査): 売上の実際の応答(一覧・詳細)が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const salesInvoicesRouter = asUserWithScreenPermissions(salesInvoicesRouterBase, SALES_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-10T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.partnerContactDocumentTypes);
  await db.delete(schema.partnerContacts);
  await db.delete(schema.mailTemplateSettings);
  await db.delete(schema.salesInvoiceAttachments);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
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
  await db.insert(schema.salesInvoices).values({
    id: "SI-1",
    partnerId: "P-1",
    invoiceDate: now,
    status: "DRAFT",
    documentType: "SALE",
    totalAmount: 1000,
    taxAmount: 100,
    billingStatus: "UNBILLED",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
  await db.insert(schema.salesInvoiceItems).values({
    id: "SII-1",
    salesInvoiceId: "SI-1",
    itemName: "品目1",
    quantity: 1,
    unitPrice: 1000,
    amount: 1000,
    sortOrder: 0,
  });
});

async function call(path: string, init: RequestInit = { method: "GET" }) {
  const ctx = createExecutionContext();
  const res = await salesInvoicesRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("売上の応答が shared の定義に合う(検査フラグ on)", () => {
  it("一覧(配列・ページ付き)の応答は salesInvoiceListResponseSchema に合う", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(salesInvoiceListResponseSchema, body).success).toBe(true);

    const paged = await call("/?page=1&limit=10");
    expect(paged.status).toBe(200);
    expect(v.safeParse(salesInvoiceListResponseSchema, await paged.json()).success).toBe(true);
  });

  it("詳細の応答は salesInvoiceDetailSchema に合う", async () => {
    const res = await call("/SI-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(salesInvoiceDetailSchema, body).success).toBe(true);
  });

  it("添付(R2保存と外部URL)がある売上の一覧・詳細の応答は各スキーマに合う", async () => {
    await db.insert(schema.salesInvoiceAttachments).values([
      { id: "SIA-1", salesInvoiceId: "SI-1", fileName: "r2.pdf", storageType: "R2", attachmentR2Path: "sales-invoices/SI-1/r2.pdf", fileType: "PDF", uploadedById: "user-001", uploadedAt: now },
      { id: "SIA-2", salesInvoiceId: "SI-1", fileName: "link", storageType: "EXTERNAL", externalUrl: "https://example.com/doc", fileType: "OTHER", uploadedById: "user-001", uploadedAt: now },
    ]);
    const list = await call("/");
    expect(list.status).toBe(200);
    expect(v.safeParse(salesInvoiceListResponseSchema, await list.json()).success).toBe(true);
    const res = await call("/SI-1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { attachments: { downloadUrl: string | null }[] };
    expect(body.attachments).toHaveLength(2);
    expect(v.safeParse(salesInvoiceDetailSchema, body).success).toBe(true);
  });
});

// ---- 売上の残りの書き込み(段階D): 分岐ごとに、実際のエンドポイントの応答が shared の定義に合うことを確かめる ----

async function postForm(path: string, method: "POST" | "PUT", invoiceData: unknown) {
  const formData = new FormData();
  formData.append("invoiceData", JSON.stringify(invoiceData));
  return call(path, { method, body: formData });
}

const invoicePayload = {
  title: "テスト売上",
  partnerId: "P-1",
  invoiceDate: "2026-10-01",
  totalAmount: 11000,
  taxAmount: 1000,
  items: [{ itemId: "ITEM-1", itemName: "品目A", quantity: 1, unitPrice: 10000, taxCategoryCode: "TAX_10" }],
};

async function seedInvoiceRow(id: string, status: string) {
  await db.insert(schema.salesInvoices).values({
    id,
    partnerId: "P-1",
    invoiceDate: now,
    status,
    documentType: "SALE",
    totalAmount: 11000,
    taxAmount: 1000,
    billingStatus: "UNBILLED",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
}

async function seedInvoiceMail(invoiceId: string, withPdf: boolean) {
  await env.COMPANY_SETTINGS.put(
    "config",
    JSON.stringify({ smtp_host: "smtp.example.com", smtp_port: 587, site_url: "https://sms.example.com" }),
  );
  await db.insert(schema.mailTemplateSettings).values({
    id: "sales_recognition",
    name: "売上",
    subjectTemplate: "【御中】売上のご案内",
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
  if (withPdf) {
    await db.insert(schema.salesInvoiceAttachments).values({
      id: `SIA-PDF-${invoiceId}`,
      salesInvoiceId: invoiceId,
      fileName: `売上_${invoiceId}.pdf`,
      storageType: "R2",
      attachmentR2Path: `sales-invoices/${invoiceId}/generated.pdf`,
      fileType: "PDF",
      uploadedById: "user-001",
      uploadedAt: now,
    });
    await env.SALES_INVOICES_BUCKET.put(`sales-invoices/${invoiceId}/generated.pdf`, "dummy-pdf", {
      httpMetadata: { contentType: "application/pdf" },
    });
  }
}

describe("売上の書き込みの応答が shared の定義に合う(検査フラグ on・段階D)", () => {
  it("POST /bulk-register(CSV取込)の応答は successMessageResponseSchema に合う", async () => {
    const header =
      "id,partnerId,salesOrderId,invoiceDate,status,documentType,totalAmount,taxAmount,itemId,itemName,sourceOrderItemId,quantity,unitPrice,taxCategoryCode";
    const row = "SI-CSV-1,P-1,,2026-10-01,DRAFT,SALE,1100,100,ITEM-1,品目A,,1,1000,TAX_10";
    const formData = new FormData();
    formData.append("file", new File([`${header}\n${row}\n`], "invoices.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: formData });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /register の応答は successIdMessageResponseSchema に合う", async () => {
    const res = await postForm("/register", "POST", invoicePayload);
    expect(res.status).toBe(200);
    expect(v.safeParse(successIdMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /:id の応答は successMessageResponseSchema に合う", async () => {
    const res = await postForm("/SI-1", "PUT", { ...invoicePayload, title: "テスト売上(修正)" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id(下書きの削除)の応答は successMessageResponseSchema に合う", async () => {
    const res = await call("/SI-1", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/submit-for-approval(承認機能 OFF で確定)の応答は successMessageResponseSchema に合う", async () => {
    const res = await call("/SI-1/submit-for-approval", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/request-deletion(下書きは直接削除)の応答は successMessageResponseSchema に合う", async () => {
    await seedInvoiceRow("SI-DEL", "DRAFT");
    const res = await call("/SI-DEL/request-deletion", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /download-request/:id/:attachmentId の応答(OTP送信受付)は successMessageResponseSchema に合う", async () => {
    await seedInvoiceRow("SI-OTP", "APPROVED");
    await seedInvoiceMail("SI-OTP", true);
    const res = await call("/download-request/SI-OTP/SIA-PDF-SI-OTP", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "contact1@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-send-email の応答(PDF 未発行の件と送信予約の件)は bulkMailResponseSchema に合う", async () => {
    await seedInvoiceRow("SI-MAIL", "APPROVED");
    await seedInvoiceMail("SI-MAIL", true);
    await seedInvoiceRow("SI-NOPDF", "APPROVED");
    const res = await call("/bulk-send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceIds: ["SI-MAIL", "SI-NOPDF"] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { results: { id: string; status: string }[] };
    expect(v.safeParse(bulkMailResponseSchema, body).success).toBe(true);
    expect(body.results.find((r) => r.id === "SI-MAIL")?.status).toBe("PENDING");
    expect(body.results.find((r) => r.id === "SI-NOPDF")?.status).toBe("FAILED");
  });

  it("POST /:id/send-email の応答(送信予約)は successMessageResponseSchema に合う", async () => {
    await seedInvoiceRow("SI-SEND", "APPROVED");
    await seedInvoiceMail("SI-SEND", true);
    const res = await call("/SI-SEND/send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipientEmail: "contact1@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

// 受注から選ぶ売上の残数量(段階D): 受注明細ごとの売上残数量が、shared の定義に合うことを確かめる
describe("売上の参照系 GET の応答が shared の定義に合う(検査フラグ on・段階D)", () => {
  it("GET /order-progress/:salesOrderId(受注明細ごとの残数量)は salesInvoiceOrderProgressResponseSchema に合う", async () => {
    await db.insert(schema.salesOrders).values({
      id: "SO-I-1", partnerId: "P-1", orderDate: now, status: "APPROVED", totalAmount: 1000, taxAmount: 0,
      createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now,
    });
    await db.insert(schema.salesOrderItems).values({
      id: "SOI-1", salesOrderId: "SO-I-1", itemId: "ITEM-X", itemName: "受注品目", inputType: "MASTER",
      quantity: 4, unitPrice: 250, amount: 1000, sortOrder: 0,
    });
    const res = await call("/order-progress/SO-I-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ salesOrderItemId: "SOI-1", basis: "ORDERED", remainingQuantity: 4 });
    expect(v.safeParse(salesInvoiceOrderProgressResponseSchema, body).success).toBe(true);
  });
});
