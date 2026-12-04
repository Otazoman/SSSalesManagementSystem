import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { receiptInstructionsRouter as receiptInstructionsRouterBase } from "./index";
import {
  receiptInstructionDetailResponseSchema,
  receiptInstructionListResponseSchema,
  receiptInstructionSubmitResponseSchema,
} from "shared/inventory/receipt-instructions";
import * as v from "valibot";
import { instructionBulkEmailResponseSchema, instructionCancelResponseSchema } from "shared/inventory/document-response";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 入荷指示の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const receiptInstructionsRouter = asUserWithScreenPermissions(receiptInstructionsRouterBase, INVENTORY_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.receiptInstructionAttachments);
  await db.delete(schema.itemReceiptInstructionItems);
  await db.delete(schema.itemReceiptInstructions);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.partners);
  await db.delete(schema.users);

  const now = new Date();
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.units).values({
    code: "PCS",
    name: "個",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.accounts).values({
    code: "ACC1",
    name: "品目",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.items).values({
    id: "ITEM1",
    name: "テスト品目",
    baseUnitCode: "PCS",
    accountCode: "ACC1",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.warehouses).values({
    id: "WH1",
    name: "本社倉庫",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.warehouses).values({
    id: "WH2",
    name: "外部倉庫",
    warehouseType: "EXTERNAL",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.partners).values({
    id: "PARTNER1",
    name: "テスト仕入先",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await receiptInstructionsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const createBody = {
  partnerId: "PARTNER1",
  warehouseId: "WH2",
  instructedReceiveDate: "2026-08-25",
  items: [{ itemId: "ITEM1", instructedQuantity: 10 }],
};

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("入荷指示の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は receiptInstructionSubmitResponseSchema に合う", async () => {
    const res = await postJson("/register", createBody);
    expect(res.status).toBe(200);
    expect(v.safeParse(receiptInstructionSubmitResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (一覧)の応答は receiptInstructionListResponseSchema に合う", async () => {
    await postJson("/register", createBody);
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(receiptInstructionListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は receiptInstructionDetailResponseSchema に合う", async () => {
    const created = await postJson("/register", createBody);
    const { headerId } = (await created.json()) as { headerId: string };
    const res = await call(`/${headerId}`);
    expect(res.status).toBe(200);
    expect(v.safeParse(receiptInstructionDetailResponseSchema, await res.json()).success).toBe(true);
  });
});

// 取消・案内メール(送信・一括送信)の応答。取消は承認済みの指示書だけ、メールは PDF 発行済みの指示書だけが対象
describe("入荷指示の取消・案内メールの応答が shared の定義に合う(検査フラグ on)", () => {
  async function seedIssued(id: string, status: string, withPdf: boolean) {
    const now = new Date();
    await db.insert(schema.itemReceiptInstructions).values({
      id,
      partnerId: "PARTNER1",
      warehouseId: "WH1",
      instructedReceiveDate: now,
      status,
      createdBy: "EMP001",
      createdAt: now,
    });
    if (withPdf) {
      await db.insert(schema.receiptInstructionAttachments).values({
        id: `ATT-${id}`,
        instructionId: id,
        fileName: "receipt.pdf",
        attachmentR2Path: `x/${id}.pdf`,
        storageType: "R2",
        fileType: "PDF",
        uploadedById: "EMP001",
        uploadedAt: now,
      });
    }
  }

  it("POST /:id/cancel の成功の応答は instructionCancelResponseSchema に合う", async () => {
    await seedIssued("RI-CANCEL", "APPROVED", false);
    const res = await call("/RI-CANCEL/cancel", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(instructionCancelResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/cancel は取消できない状態(未承認)なら 400 を返す(成功の形は検査しない)", async () => {
    await seedIssued("RI-UNAPPROVED", "UNAPPROVED", false);
    const res = await call("/RI-UNAPPROVED/cancel", { method: "POST" });
    expect(res.status).toBe(400);
  });

  it("POST /:id/send-email の応答(送信の予約)は successMessageResponseSchema に合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ site_url: "https://sms.example.com" }));
    await seedIssued("RI-MAIL1", "APPROVED", true);
    const res = await postJson("/RI-MAIL1/send-email", { recipientEmail: "to@example.com" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-send-email: 全件送れた時の応答は instructionBulkEmailResponseSchema に合う(success: true)", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ site_url: "https://sms.example.com" }));
    await db.update(schema.warehouses).set({ email: "wh1@example.com" }).where(eq(schema.warehouses.id, "WH1"));
    await seedIssued("RI-BULK1", "APPROVED", true);
    const res = await postJson("/bulk-send-email", { ids: ["RI-BULK1"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect((body as { success: boolean }).success).toBe(true);
    expect(v.safeParse(instructionBulkEmailResponseSchema, body).success).toBe(true);
  });

  it("POST /bulk-send-email: 一部が失敗した時の応答は instructionBulkEmailResponseSchema に合う(success: false・FAILED の件つき)", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ site_url: "https://sms.example.com" }));
    await db.update(schema.warehouses).set({ email: "wh1@example.com" }).where(eq(schema.warehouses.id, "WH1"));
    await seedIssued("RI-BULK2", "APPROVED", true);
    await seedIssued("RI-BULK3", "APPROVED", false);
    const res = await postJson("/bulk-send-email", { ids: ["RI-BULK2", "RI-BULK3", "RI-NOPE"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect((body as { success: boolean }).success).toBe(false);
    expect(v.safeParse(instructionBulkEmailResponseSchema, body).success).toBe(true);
  });
});

// 書類のダウンロード用 OTP の発行(download-request)の応答(検査フラグ on)
describe("入荷指示書のダウンロード用OTP発行の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /:id/download-request/:attachmentId の応答は successMessageResponseSchema に合う", async () => {
    const at = new Date();
    await db.insert(schema.warehouses).values({ id: "WH-DL-RI", name: "DL外部倉庫", warehouseType: "EXTERNAL", email: "wh-dl-ri@example.com", createdBy: "EMP001", createdAt: at, updatedBy: "EMP001", updatedAt: at });
    await db.insert(schema.itemReceiptInstructions).values({ id: "RI-DL", partnerId: "PARTNER1", warehouseId: "WH-DL-RI", instructedReceiveDate: at, status: "APPROVED", createdBy: "EMP001", createdAt: at });
    await db.insert(schema.receiptInstructionAttachments).values({ id: "ATT-RI-DL", instructionId: "RI-DL", fileName: "receipt-dl.pdf", storageType: "R2", attachmentR2Path: "receipt-instructions/RI-DL/generated.pdf", fileType: "PDF", uploadedById: "EMP001", uploadedAt: at });
    await env.RECEIPT_INSTRUCTIONS_BUCKET.put("receipt-instructions/RI-DL/generated.pdf", "dummy-pdf-content", { httpMetadata: { contentType: "application/pdf" } });
    const res = await call("/download-request/RI-DL/ATT-RI-DL", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

// 差戻し後の修正・再申請(PUT /:id)の応答(検査フラグ on)
describe("入荷指示の修正・再申請の応答が shared の定義に合う(検査フラグ on)", () => {
  it("PUT /:id の応答は receiptInstructionSubmitResponseSchema に合う", async () => {
    const at = new Date();
    await db.insert(schema.itemReceiptInstructions).values({
      id: "RI-REMANDED",
      partnerId: "PARTNER1",
      warehouseId: "WH2",
      instructedReceiveDate: at,
      status: "REMANDED",
      createdBy: "EMP001",
      createdAt: at,
    });
    const res = await call("/RI-REMANDED", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(createBody),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(receiptInstructionSubmitResponseSchema, await res.json()).success).toBe(true);
  });
});
