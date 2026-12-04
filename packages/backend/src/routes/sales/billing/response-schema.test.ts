import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { billingRouter as billingRouterBase } from "./index";
import { billingListResponseSchema, billingDetailSchema } from "shared/sales/billing";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { grantAllDocumentTypesToEmailTargets } from "../../../../test/support/contact-document-types";
import { successMessageResponseSchema, successIdMessageResponseSchema } from "shared/validation/success-message";
import { bulkMailResponseSchema } from "shared/validation/bulk-mail";
import {
  billingPaymentReceiptRecordResponseSchema,
  billingPaymentReceiptCancelResponseSchema,
} from "shared/sales/billing-mutation";

// メールの実際の送信(SMTP)だけを差し替える。送信の予約(mailDeliveryLogs への登録)は本物の処理で行う
vi.mock("../../../platform/mail/mailer", () => ({
  sendEmail: vi.fn(async () => {}),
}));

// TSK-019 段階D(テスト時の検査): 請求の実際の応答(一覧・詳細)が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const billingRouter = asUserWithScreenPermissions(billingRouterBase, SALES_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-10T00:00:00Z");

beforeEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.delete(schema.partnerContactDocumentTypes);
  await db.delete(schema.partnerContacts);
  await db.delete(schema.mailTemplateSettings);
  await db.delete(schema.paymentReceipts);
  await db.delete(schema.refunds);
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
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
  await db.insert(schema.billingHeaders).values({
    id: "BL-1",
    partnerId: "P-1",
    billingDate: now,
    mode: "PER_TRANSACTION",
    status: "DRAFT",
    totalAmount: 11000,
    taxAmount: 1000,
    reconciledAmount: 0,
    reconciliationStatus: "UNRECONCILED",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = { method: "GET" }) {
  const ctx = createExecutionContext();
  const res = await billingRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("請求の応答が shared の定義に合う(検査フラグ on)", () => {
  it("一覧(配列・ページ付き)の応答は billingListResponseSchema に合う", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(billingListResponseSchema, body).success).toBe(true);

    const paged = await call("/?page=1&limit=10");
    expect(paged.status).toBe(200);
    expect(v.safeParse(billingListResponseSchema, await paged.json()).success).toBe(true);
  });

  it("詳細の応答は billingDetailSchema に合う", async () => {
    const res = await call("/BL-1");
    expect(res.status).toBe(200);
    expect(v.safeParse(billingDetailSchema, await res.json()).success).toBe(true);
  });

  it("詳細(売上の明細・手入力の明細・入金消込・返金あり)の応答は billingDetailSchema に合う", async () => {
    const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };
    await db.insert(schema.salesInvoices).values({
      id: "SI-1",
      partnerId: "P-1",
      invoiceDate: now,
      status: "APPROVED",
      documentType: "SALE",
      totalAmount: 1000,
      taxAmount: 100,
      billingStatus: "BILLED",
      ...audit,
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
    await db.insert(schema.billingItems).values([
      { id: "BI-1", billingHeaderId: "BL-1", salesInvoiceId: "SI-1", amount: 1000, taxAmount: 100, sortOrder: 0 },
      { id: "BI-2", billingHeaderId: "BL-1", salesInvoiceId: null, amount: 500, taxAmount: 50, sortOrder: 1, itemName: "手入力の品目", quantity: 2, unitPrice: 250, taxCategoryCode: null },
    ]);
    await db.insert(schema.paymentReceipts).values({
      id: "PR-1",
      billingHeaderId: "BL-1",
      receivedDate: now,
      amount: 5000,
      method: "BANK_TRANSFER",
      reconciledById: "user-001",
      reconciledAt: now,
    });
    await db.insert(schema.refunds).values({
      id: "RF-1",
      direction: "TO_CUSTOMER",
      partnerId: "P-1",
      refundDate: now,
      amount: 1000,
      method: "BANK_TRANSFER",
      sourceType: "BILLING",
      sourceId: "BL-1",
      approvalStatus: "APPROVED",
      ...audit,
    });
    const res = await call("/BL-1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[]; paymentReceipts: unknown[]; refunds: unknown[] };
    expect(body.items).toHaveLength(2);
    expect(body.paymentReceipts).toHaveLength(1);
    expect(body.refunds).toHaveLength(1);
    expect(v.safeParse(billingDetailSchema, body).success).toBe(true);
  });
});

// ---- 請求の残りの書き込み(段階D): 入金消込(記録・取消)を含む、分岐ごとの応答が shared の定義に合うことを確かめる ----

async function jsonCall(path: string, method: string, body?: unknown) {
  return call(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function seedIssuedBilling(id: string, invoicePdfR2Path: string | null = null) {
  await db.insert(schema.billingHeaders).values({
    id,
    invoicePdfR2Path,
    partnerId: "P-1",
    billingDate: now,
    mode: "PER_TRANSACTION",
    status: "ISSUED",
    totalAmount: 11000,
    taxAmount: 1000,
    reconciledAmount: 0,
    reconciliationStatus: "UNRECONCILED",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
}

// 入金消込の承認フロー(承認機能 ON の時に必要)
async function seedPaymentApprovalFlow() {
  await db.insert(schema.roles).values({ id: "approver_payments", name: "approver_payments", createdAt: now }).onConflictDoNothing();
  await db.insert(schema.approvalFlows).values({
    id: "flow_payments", name: "flow_payments", requestType: "sales_billing", minAmount: 0, maxAmount: 999999999, isActive: true,
  }).onConflictDoNothing();
  await db.insert(schema.approvalFlowSteps).values({
    id: "flow_payments-step-1", flowId: "flow_payments", stepOrder: 1, approverRoleId: "approver_payments",
  }).onConflictDoNothing();
}

const receiptPayload = { receivedDate: "2026-10-05", amount: 11000, method: "BANK_TRANSFER" };

describe("請求の書き込みの応答が shared の定義に合う(検査フラグ on・段階D)", () => {
  it("POST /:id/payment-receipts(入金の記録・承認 OFF)と DELETE /:id/payment-receipts/:receiptId(取消・承認 OFF)の応答は各スキーマに合う", async () => {
    await seedIssuedBilling("BL-PAY");
    const recorded = await jsonCall("/BL-PAY/payment-receipts", "POST", receiptPayload);
    expect(recorded.status).toBe(200);
    const recBody = (await recorded.json()) as { reconciliationStatus: string };
    expect(v.safeParse(billingPaymentReceiptRecordResponseSchema, recBody).success).toBe(true);
    expect(recBody.reconciliationStatus).toBe("RECONCILED");

    const receipt = await db.select().from(schema.paymentReceipts).where(eq(schema.paymentReceipts.billingHeaderId, "BL-PAY"));
    expect(receipt).toHaveLength(1);
    const cancelled = await call(`/BL-PAY/payment-receipts/${receipt[0].id}`, { method: "DELETE" });
    expect(cancelled.status).toBe(200);
    const cancelBody = await cancelled.json();
    expect(v.safeParse(billingPaymentReceiptCancelResponseSchema, cancelBody).success).toBe(true);
  });

  it("入金の記録・取消が承認待ちになる時(承認 ON)の応答は approvalPending を含み、各スキーマに合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_cash_receipt_approval_enabled: true }));
    await seedPaymentApprovalFlow();
    await seedIssuedBilling("BL-APV");
    const recorded = await jsonCall("/BL-APV/payment-receipts", "POST", receiptPayload);
    expect(recorded.status).toBe(200);
    const recBody = await recorded.json();
    expect(v.safeParse(billingPaymentReceiptRecordResponseSchema, recBody).success).toBe(true);
    expect(recBody).toMatchObject({ approvalPending: true });

    // 承認済みの入金を取り消す申請(承認 ON の取消は承認待ちになる)
    await db.insert(schema.paymentReceipts).values({
      id: "PR-APPROVED",
      billingHeaderId: "BL-APV",
      receivedDate: now,
      amount: 5000,
      method: "BANK_TRANSFER",
      adjustmentAmount: 0,
      reconciledById: "user-001",
      reconciledAt: now,
      approvalStatus: "APPROVED",
    });
    const cancelled = await call("/BL-APV/payment-receipts/PR-APPROVED", { method: "DELETE" });
    expect(cancelled.status).toBe(200);
    const cancelBody = await cancelled.json();
    expect(v.safeParse(billingPaymentReceiptCancelResponseSchema, cancelBody).success).toBe(true);
    expect(cancelBody).toMatchObject({ approvalPending: true });
  });

  it("POST /bulk-register(請求の CSV 取込)の応答は successMessageResponseSchema に合う", async () => {
    const csv = "id,partnerId,billingDate,mode,status,totalAmount,taxAmount\nBL-CSV-1,P-1,2026-10-01,PER_TRANSACTION,DRAFT,1000,100\n";
    const formData = new FormData();
    formData.append("file", new File([csv], "billing.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: formData });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /payment-receipts/bulk-register(入金の CSV 取込)の応答は successMessageResponseSchema に合う", async () => {
    await seedIssuedBilling("BL-CSVPAY");
    const csv = "billingHeaderId,receivedDate,amount,method\nBL-CSVPAY,2026-10-05,11000,BANK_TRANSFER\n";
    const formData = new FormData();
    formData.append("file", new File([csv], "receipts.csv", { type: "text/csv" }));
    const res = await call("/payment-receipts/bulk-register", { method: "POST", body: formData });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /register の応答は successIdMessageResponseSchema に合う", async () => {
    const res = await jsonCall("/register", "POST", {
      partnerId: "P-1",
      billingDate: "2026-10-01",
      mode: "PER_TRANSACTION",
      manualItems: [{ itemName: "手入力の品目", quantity: 1, unitPrice: 1000, taxCategoryCode: "TAX_10" }],
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successIdMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/submit-for-approval の応答(承認 ON・申請)は successMessageResponseSchema に合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_billing_approval_enabled: true }));
    await seedPaymentApprovalFlow();
    await db.insert(schema.billingHeaders).values({
      id: "BL-SUB",
      partnerId: "P-1",
      billingDate: now,
      mode: "PER_TRANSACTION",
      status: "DRAFT",
      totalAmount: 11000,
      taxAmount: 1000,
      reconciledAmount: 0,
      reconciliationStatus: "UNRECONCILED",
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
    const submit = await call("/BL-SUB/submit-for-approval", { method: "POST" });
    expect(submit.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await submit.json()).success).toBe(true);
  });

  it("DELETE /:id(下書きの削除)の応答は successMessageResponseSchema に合う", async () => {
    await seedIssuedBilling("BL-DEL");

    await db.insert(schema.billingHeaders).values({
      id: "BL-DRAFT",
      partnerId: "P-1",
      billingDate: now,
      mode: "PER_TRANSACTION",
      status: "DRAFT",
      totalAmount: 0,
      taxAmount: 0,
      reconciledAmount: 0,
      reconciliationStatus: "UNRECONCILED",
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
    const res = await call("/BL-DRAFT", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/send-email の応答(送信予約)と POST /bulk-send-email の応答(PDF 未発行の件を含む)は各スキーマに合う", async () => {
    await env.COMPANY_SETTINGS.put(
      "config",
      JSON.stringify({ smtp_host: "smtp.example.com", smtp_port: 587, site_url: "https://sms.example.com" }),
    );
    await db.insert(schema.mailTemplateSettings).values({
      id: "billing_invoice",
      name: "請求書",
      subjectTemplate: "【御中】ご請求書のご送付について",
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
    // 請求書の PDF(発行済みの請求の保存先)を持つ請求と、持たない請求
    await seedIssuedBilling("BL-MAIL", "billing/BL-MAIL/generated_invoice.pdf");
    await seedIssuedBilling("BL-NOPDF", null);
    await env.BILLING_BUCKET.put("billing/BL-MAIL/generated_invoice.pdf", "dummy-pdf");

    const bulk = await jsonCall("/bulk-send-email", "POST", { billingHeaderIds: ["BL-MAIL", "BL-NOPDF"] });
    expect(bulk.status).toBe(200);
    expect(v.safeParse(bulkMailResponseSchema, await bulk.json()).success).toBe(true);

    const single = await jsonCall("/BL-MAIL/send-email", "POST", { recipientEmail: "contact1@example.com" });
    expect(single.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await single.json()).success).toBe(true);
  });
});
