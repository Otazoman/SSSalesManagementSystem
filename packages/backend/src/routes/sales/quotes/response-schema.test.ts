import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { quotesRouter as quotesRouterBase } from "./index";
import {
  quoteListResponseSchema,
  quoteDetailResponseSchema,
  quoteMutationResponseSchema,
} from "shared/sales/quotes";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { bulkMailResponseSchema } from "shared/validation/bulk-mail";
import { grantAllDocumentTypesToEmailTargets } from "../../../../test/support/contact-document-types";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 見積の実際の応答(一覧・詳細・登録)が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// メールの実際の送信(SMTP)だけを差し替える。送信の予約(mailDeliveryLogs への登録)は本物の処理で行う
vi.mock("../../../platform/mail/mailer", () => ({
  sendEmail: vi.fn(async () => {}),
}));

const quotesRouter = asUserWithScreenPermissions(quotesRouterBase, SALES_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-10T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.quoteAttachments);
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.partnerContactDocumentTypes);
  await db.delete(schema.partnerContacts);
  await db.delete(schema.mailTemplateSettings);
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
  const res = await quotesRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function registerOne() {
  const formData = new FormData();
  formData.append(
    "quoteData",
    JSON.stringify({
      title: "事務用品見積",
      partnerId: "P-1",
      quoteDate: "2026-12-01",
      items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, unitPrice: 500 }],
      attachments: [{ fileName: "見積書", storageType: "GOOGLE_DRIVE", externalUrl: "https://example.com/quote" }],
    }),
  );
  const res = await call("/register", { method: "POST", body: formData });
  expect(res.status).toBe(200);
  return (await res.json()) as { id: string; success: boolean; message: string };
}

describe("見積の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は quoteMutationResponseSchema に合う", async () => {
    const body = await registerOne();
    expect(v.safeParse(quoteMutationResponseSchema, body).success).toBe(true);
  });

  it("GET / (配列)の応答は quoteListResponseSchema に合う(空・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(quoteListResponseSchema, await empty.json()).success).toBe(true);

    await registerOne();
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(quoteListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は quoteListResponseSchema に合う", async () => {
    await registerOne();
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(quoteListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id の応答(明細・添付)は quoteDetailResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(1);
    expect(body.attachments).toHaveLength(1);
    expect(v.safeParse(quoteDetailResponseSchema, body).success).toBe(true);
  });
});

// 添付(R2保存と外部リンク)がある見積の一覧・詳細が、厳密な定義(v.object)に合うことを確かめる。
describe("見積の添付(R2・外部)の応答が shared の定義に合う(検査フラグ on)", () => {
  it("R2 添付と外部 URL 添付がある見積の一覧・詳細は各スキーマに合う", async () => {
    const { id } = await registerOne();
    await db.insert(schema.quoteAttachments).values([
      { id: "QA-R2", quoteId: id, fileName: "r2.pdf", storageType: "R2", attachmentR2Path: "quotes/QA-R2/r2.pdf", fileType: "PDF", uploadedById: "EMP001", uploadedAt: now },
      { id: "QA-EXT", quoteId: id, fileName: "link", storageType: "EXTERNAL_LINK", externalUrl: "https://example.com/q", fileType: "OTHER", uploadedById: "EMP001", uploadedAt: now },
    ]);
    const list = await call("/");
    expect(list.status).toBe(200);
    expect(v.safeParse(quoteListResponseSchema, await list.json()).success).toBe(true);

    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { attachments: { id: string; downloadUrl: string | null }[] };
    expect(body.attachments).toHaveLength(3);
    expect(body.attachments.find((a) => a.id === "QA-R2")?.downloadUrl).toMatch(/\/api\/quotes\/download\//);
    expect(body.attachments.find((a) => a.id === "QA-EXT")?.downloadUrl).toBe("https://example.com/q");
    expect(v.safeParse(quoteDetailResponseSchema, body).success).toBe(true);
  });

  it("厳密な定義は、必須の列が欠けた応答を通さない(明細の sortOrder を外すと不一致)", async () => {
    const { id } = await registerOne();
    const body = (await (await call(`/${id}`)).json()) as { items: Record<string, unknown>[] };
    expect(v.safeParse(quoteDetailResponseSchema, body).success).toBe(true);
    delete body.items[0].sortOrder;
    expect(v.safeParse(quoteDetailResponseSchema, body).success).toBe(false);
  });
});

// TSK-019 段階D(テスト時の検査): 見積の修正・削除の応答(successMessageResponseSchema)が、実際の応答に合うことを確かめる。
describe("見積の修正・削除の応答が shared の定義に合う(検査フラグ on)", () => {
  it("PUT /:id の応答は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const formData = new FormData();
    formData.append(
      "quoteData",
      JSON.stringify({
        title: "事務用品見積(修正)",
        partnerId: "P-1",
        quoteDate: "2026-12-01",
        items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 3, unitPrice: 500 }],
        attachments: [],
      }),
    );
    const res = await call(`/${id}`, { method: "PUT", body: formData });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
  });

  it("DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
  });
});

// TSK-019 段階D(テスト時の検査): 見積の残りの書き込み(CSV取込・承認申請・削除申請・OTP・メール・失注)の応答を、
// 実際のエンドポイントで確かめる。分岐ごとに応答の形が違うため、分岐を1つずつ通す。
async function seedQuoteRow(id: string, status: string) {
  const now = new Date("2026-09-10T00:00:00Z");
  await db.insert(schema.quotes).values({
    id,
    partnerId: "P-1",
    quoteDate: now,
    status,
    totalAmount: 1000,
    taxAmount: 100,
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
}

async function seedQuotePdf(quoteId: string, attachmentId: string) {
  const now = new Date("2026-09-10T00:00:00Z");
  await db.insert(schema.quoteAttachments).values({
    id: attachmentId,
    quoteId,
    fileName: `見積書_${quoteId}.pdf`,
    storageType: "R2",
    attachmentR2Path: `quotes/${quoteId}/generated.pdf`,
    fileType: "PDF",
    uploadedById: "EMP001",
    uploadedAt: now,
  });
  await env.QUATES_BUCKET.put(`quotes/${quoteId}/generated.pdf`, "dummy-pdf", {
    httpMetadata: { contentType: "application/pdf" },
  });
}

async function seedMailSetup() {
  const now = new Date("2026-09-10T00:00:00Z");
  await env.COMPANY_SETTINGS.put(
    "config",
    JSON.stringify({ smtp_host: "smtp.example.com", smtp_port: 587, site_url: "https://sms.example.com" }),
  );
  await db.insert(schema.mailTemplateSettings).values({
    id: "sales_quote",
    name: "見積書",
    subjectTemplate: "【御中】見積書のご送付について",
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
}

// 承認フロー(承認機能 ON の時に必要)。承認者のロールだけあれば申請は作られる
async function seedApprovalFlow() {
  const now = new Date("2026-09-10T00:00:00Z");
  await db.insert(schema.roles).values({ id: "approver_quotes", name: "approver_quotes", createdAt: now }).onConflictDoNothing();
  await db.insert(schema.approvalFlows).values({
    id: "flow_quotes",
    name: "flow_quotes",
    requestType: "sales_quotes",
    minAmount: 0,
    maxAmount: 999999999,
    isActive: true,
  }).onConflictDoNothing();
  await db.insert(schema.approvalFlowSteps).values({
    id: "flow_quotes-step-1",
    flowId: "flow_quotes",
    stepOrder: 1,
    approverRoleId: "approver_quotes",
  }).onConflictDoNothing();
}

async function postJsonCall(path: string, body: unknown) {
  return call(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("見積の残りの書き込みの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /bulk-register(CSV取込)の応答は successMessageResponseSchema に合う", async () => {
    const csvHeader =
      "id,partnerId,companyDepartment,quoteDate,validUntil,status,totalAmount,taxAmount,memo,terms,updatedBy,itemId,itemName,inputType,quantity,unitPrice";
    const csvRow = "Q-CSV-1,P-1,,2026-01-01,,DRAFT,1000,100,,,user-001,ITEM-100,テスト品目,MASTER,1,1000";
    const formData = new FormData();
    formData.append("file", new File([`${csvHeader}\n${csvRow}\n`], "quotes.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: formData });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/submit-for-approval: 承認機能 OFF の応答(直接確定)は successMessageResponseSchema に合う", async () => {
    await seedQuoteRow("Q-SUB-OFF", "DRAFT");
    const res = await postJsonCall("/Q-SUB-OFF/submit-for-approval", {});
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: "承認機能が無効のため、見積を確定しました" });
  });

  it("POST /:id/submit-for-approval: 承認機能 ON の応答(申請)は successMessageResponseSchema に合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_quote_approval_enabled: true }));
    await seedApprovalFlow();
    await seedQuoteRow("Q-SUB-ON", "DRAFT");
    const res = await postJsonCall("/Q-SUB-ON/submit-for-approval", {});
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: "見積の承認を申請しました" });
  });

  it("POST /:id/request-deletion: 未申請の下書きは直接削除の応答(successMessage)に合う", async () => {
    await seedQuoteRow("Q-DEL-DRAFT", "DRAFT");
    const res = await call("/Q-DEL-DRAFT/request-deletion", { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ success: true, message: "見積データおよび紐づくR2添付ファイルを完全に削除しました" });
  });

  it("POST /:id/request-deletion: 承認済みの見積は削除申請の応答(successMessage)に合う", async () => {
    await seedApprovalFlow();
    await seedQuoteRow("Q-DEL-APP", "APPROVED");
    const res = await call("/Q-DEL-APP/request-deletion", { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: "見積の削除を申請しました" });
  });

  it("POST /download-request/:id/:attachmentId の応答(OTP送信受付)は successMessageResponseSchema に合う", async () => {
    await seedQuoteRow("Q-OTP-1", "APPROVED");
    await seedQuotePdf("Q-OTP-1", "QA-OTP-1");
    await seedMailSetup();
    const res = await postJsonCall("/download-request/Q-OTP-1/QA-OTP-1", { email: "contact1@example.com" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-send-email: PDF 未発行・担当者なし・送信予約(PENDING)の各件を含む応答は bulkMailResponseSchema に合う", async () => {
    await seedMailSetup();
    await seedQuoteRow("Q-MAIL-OK", "APPROVED");
    await seedQuotePdf("Q-MAIL-OK", "QA-MAIL-OK");
    await seedQuoteRow("Q-MAIL-NOPDF", "APPROVED");
    const res = await postJsonCall("/bulk-send-email", { quoteIds: ["Q-MAIL-OK", "Q-MAIL-NOPDF"] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { results: { id: string; status: string }[] };
    expect(v.safeParse(bulkMailResponseSchema, body).success).toBe(true);
    expect(body.results.find((r) => r.id === "Q-MAIL-OK")?.status).toBe("PENDING");
    expect(body.results.find((r) => r.id === "Q-MAIL-NOPDF")?.status).toBe("FAILED");
  });

  it("POST /:id/send-email の応答(送信予約)は successMessageResponseSchema に合う", async () => {
    await seedMailSetup();
    await seedQuoteRow("Q-SEND-1", "APPROVED");
    await seedQuotePdf("Q-SEND-1", "QA-SEND-1");
    const res = await postJsonCall("/Q-SEND-1/send-email", { recipientEmail: "contact1@example.com" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/mark-lost → /:id/cancel-lost の応答は successMessageResponseSchema に合う", async () => {
    await seedQuoteRow("Q-LOST-1", "APPROVED");
    const lost = await postJsonCall("/Q-LOST-1/mark-lost", { lostDate: "2026-12-01", lostReason: "価格" });
    expect(lost.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await lost.json()).success).toBe(true);

    const cancel = await call("/Q-LOST-1/cancel-lost", { method: "POST" });
    expect(cancel.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await cancel.json()).success).toBe(true);
  });
});
