import { describe, it, expect, beforeAll } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import * as otpSchema from "../../../db/otp-schema";
import * as auditSchema from "../../../db/audit-schema";
import { salesInvoicesRouter } from "./index";
import { grantAllDocumentTypesToEmailTargets } from "../../../../test/support/contact-document-types";
import { latestDownloadOtpCodeFromMail } from "../../../../test/support/otp-mail";
import { hashLoginOtpCode } from "../../../platform/auth/login-otp";

// K-4-1: quote-download.service.ts/otp-download.test.tsと同型
const PARTNER_ID = "P-INV-OTP-TEST";
const INVOICE_ID = "UR-OTP-TEST";
const ATTACHMENT_ID = "ATT-INV-OTP-TEST";
const R2_PATH = "sales-invoices/UR-OTP-TEST/generated_invoice.pdf";
const REGISTERED_EMAIL = "registered@example.com";
const UNREGISTERED_EMAIL = "unregistered@example.com";
const RATE_LIMIT_EMAIL = "rate-limit-target@example.com";

async function seedInvoiceWithAttachment() {
  const db = drizzle(env.DB, { schema });
  const now = new Date();

  await db.insert(schema.partners).values({
    id: PARTNER_ID,
    name: "OTPテスト取引先",
    createdBy: "SYSTEM",
    createdAt: now,
    updatedBy: "SYSTEM",
    updatedAt: now,
  });

  await db.insert(schema.partnerContacts).values({
    id: "PC-INV-OTP-TEST",
    partnerId: PARTNER_ID,
    contactType: "PRIMARY",
    email: REGISTERED_EMAIL,
    isEmailTarget: true,
    status: "active",
    createdBy: "SYSTEM",
    createdAt: now,
    updatedBy: "SYSTEM",
    updatedAt: now,
  });

  await db.insert(schema.partnerContacts).values({
    id: "PC-INV-OTP-RATE-LIMIT",
    partnerId: PARTNER_ID,
    contactType: "SECONDARY",
    email: RATE_LIMIT_EMAIL,
    isEmailTarget: true,
    status: "active",
    createdBy: "SYSTEM",
    createdAt: now,
    updatedBy: "SYSTEM",
    updatedAt: now,
  });
  await grantAllDocumentTypesToEmailTargets(env.DB);

  await db.insert(schema.salesInvoices).values({
    id: INVOICE_ID,
    partnerId: PARTNER_ID,
    invoiceDate: now,
    totalAmount: 1000,
    taxAmount: 100,
    createdBy: "SYSTEM",
    createdAt: now,
    updatedBy: "SYSTEM",
    updatedAt: now,
  });

  await db.insert(schema.salesInvoiceAttachments).values({
    id: ATTACHMENT_ID,
    salesInvoiceId: INVOICE_ID,
    fileName: "請求書_UR-OTP-TEST.pdf",
    storageType: "R2",
    attachmentR2Path: R2_PATH,
    fileType: "PDF",
    uploadedById: "SYSTEM",
    uploadedAt: now,
  });

  await env.QUATES_BUCKET.put(R2_PATH, "dummy-pdf-content", {
    httpMetadata: { contentType: "application/pdf" },
  });
}

async function postJson(path: string, body: unknown) {
  return salesInvoicesRouter.request(
    path,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    env,
  );
}

// BUG-122: コードは DB にハッシュで保存するため、送ったメールの本文から読む
async function getLatestOtpCode(email: string): Promise<string> {
  return latestDownloadOtpCodeFromMail({ recipientTo: email });
}

describe("K-4-1: 売上関連書類OTPダウンロード", () => {
  beforeAll(async () => {
    await seedInvoiceWithAttachment();
  });

  it("登録済み連絡先のメールアドレスならOTPが発行・記録される", async () => {
    const res = await postJson(`/download-request/${INVOICE_ID}/${ATTACHMENT_ID}`, {
      email: REGISTERED_EMAIL,
    });
    expect(res.status).toBe(200);

    const dbOtp = drizzle(env.DB_OTP, { schema: otpSchema });
    const rows = await dbOtp
      .select()
      .from(otpSchema.otpChallenges)
      .where(eq(otpSchema.otpChallenges.email, REGISTERED_EMAIL));
    expect(rows.length).toBeGreaterThan(0);
    // BUG-122: DB にはハッシュで保存し、メールで送るコードは4桁
    expect(rows[0].otpCode).toMatch(/^[0-9a-f]{64}$/);
    expect(await getLatestOtpCode(REGISTERED_EMAIL)).toMatch(/^\d{4}$/);
    expect(rows[0].documentType).toBe("sales_invoice");
  });

  it("未登録のメールアドレスの場合は同じ成功メッセージを返すがOTPは発行されない(デフォルト制限ON)", async () => {
    const res = await postJson(`/download-request/${INVOICE_ID}/${ATTACHMENT_ID}`, {
      email: UNREGISTERED_EMAIL,
    });
    expect(res.status).toBe(200);

    const dbOtp = drizzle(env.DB_OTP, { schema: otpSchema });
    const rows = await dbOtp
      .select()
      .from(otpSchema.otpChallenges)
      .where(eq(otpSchema.otpChallenges.email, UNREGISTERED_EMAIL));
    expect(rows.length).toBe(0);

    const dbLog = drizzle(env.DB_LOG, { schema: auditSchema });
    const mailRows = await dbLog
      .select()
      .from(auditSchema.mailDeliveryLogs)
      .where(eq(auditSchema.mailDeliveryLogs.recipientTo, UNREGISTERED_EMAIL));
    expect(mailRows.length).toBe(0);
  });

  it("正しいOTPで検証するとファイルが返る", async () => {
    await postJson(`/download-request/${INVOICE_ID}/${ATTACHMENT_ID}`, {
      email: REGISTERED_EMAIL,
    });
    const otpCode = await getLatestOtpCode(REGISTERED_EMAIL);

    const res = await postJson(`/download-verify/${INVOICE_ID}/${ATTACHMENT_ID}`, {
      email: REGISTERED_EMAIL,
      otp: otpCode,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    const text = await res.text();
    expect(text).toBe("dummy-pdf-content");
  });

  it("誤ったOTPを入力すると400・残り試行回数が減る", async () => {
    await postJson(`/download-request/${INVOICE_ID}/${ATTACHMENT_ID}`, {
      email: REGISTERED_EMAIL,
    });

    const res = await postJson(`/download-verify/${INVOICE_ID}/${ATTACHMENT_ID}`, {
      email: REGISTERED_EMAIL,
      otp: "0000",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain("残り試行可能回数");
  });

  it("OTPを発行していない状態で検証すると400", async () => {
    const res = await postJson(`/download-verify/${INVOICE_ID}/${ATTACHMENT_ID}`, {
      email: "never-requested@example.com",
      otp: "1234",
    });
    expect(res.status).toBe(400);
  });

  // REQ-007: 入力なしで、登録済みの宛先の全員に同じコードを送る。回数制限は帳票の単位(メールアドレスでは数えない)
  it("入力なしで発行でき、登録済みの宛先の全員に同じコードが届く。短時間の連続の発行は帳票の単位で制限される", async () => {
    const dbOtp = drizzle(env.DB_OTP, { schema: otpSchema });
    const rowsOf = () =>
      dbOtp.select().from(otpSchema.otpChallenges).where(eq(otpSchema.otpChallenges.documentId, INVOICE_ID));
    await dbOtp.delete(otpSchema.otpChallenges);

    const first = await postJson(`/download-request/${INVOICE_ID}/${ATTACHMENT_ID}`, {});
    expect(first.status).toBe(200);
    const firstRows = await rowsOf();
    expect(firstRows.length).toBeGreaterThan(0);
    // 1回の発行では、全員に同じコード(BUG-122: DB は行ごとのハッシュのため、メールで送ったコードから計算して確かめる)
    const sentCode = await latestDownloadOtpCodeFromMail({ documentId: INVOICE_ID });
    for (const r of firstRows) expect(r.otpCode).toBe(await hashLoginOtpCode(r.id, sentCode));
    expect(firstRows.some((r) => r.email === REGISTERED_EMAIL)).toBe(true);

    for (let i = 0; i < 10; i++) {
      expect((await postJson(`/download-request/${INVOICE_ID}/${ATTACHMENT_ID}`, {})).status).toBe(200);
    }
    const atLimit = (await rowsOf()).length;
    // 上限を超えた分は、成功の文言は返すが新しいコードを発行しない
    expect((await postJson(`/download-request/${INVOICE_ID}/${ATTACHMENT_ID}`, {})).status).toBe(200);
    expect((await rowsOf()).length).toBe(atLimit);
  });
});
