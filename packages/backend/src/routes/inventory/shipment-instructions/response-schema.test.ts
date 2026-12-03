import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { shipmentInstructionsRouter as shipmentInstructionsRouterBase } from "./index";
import {
  shipmentInstructionDetailResponseSchema,
  shipmentInstructionListResponseSchema,
  shipmentInstructionSubmitResponseSchema,
} from "shared/inventory/shipment-instructions";
import * as v from "valibot";
import { instructionBulkEmailResponseSchema, instructionCancelResponseSchema } from "shared/inventory/document-response";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 出荷指示の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const shipmentInstructionsRouter = asUserWithScreenPermissions(shipmentInstructionsRouterBase, INVENTORY_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.shipmentInstructionAttachments);
  await db.delete(schema.itemShipmentInstructionItems);
  await db.delete(schema.itemShipmentInstructions);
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
    name: "テスト得意先",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await shipmentInstructionsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const createBody = {
  partnerId: "PARTNER1",
  warehouseId: "WH2",
  instructedShipDate: "2026-08-25",
  items: [{ itemId: "ITEM1", instructedQuantity: 10 }],
};

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("出荷指示の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は shipmentInstructionSubmitResponseSchema に合う", async () => {
    const res = await postJson("/register", createBody);
    expect(res.status).toBe(200);
    expect(v.safeParse(shipmentInstructionSubmitResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (一覧)の応答は shipmentInstructionListResponseSchema に合う", async () => {
    await postJson("/register", createBody);
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(shipmentInstructionListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は shipmentInstructionDetailResponseSchema に合う", async () => {
    const created = await postJson("/register", createBody);
    const { headerId } = (await created.json()) as { headerId: string };
    const res = await call(`/${headerId}`);
    expect(res.status).toBe(200);
    expect(v.safeParse(shipmentInstructionDetailResponseSchema, await res.json()).success).toBe(true);
  });
});

// 取消・案内メール(送信・一括送信)の応答。取消は承認済みの指示書だけ、メールは PDF 発行済みの指示書だけが対象
describe("出荷指示の取消・案内メールの応答が shared の定義に合う(検査フラグ on)", () => {
  async function seedIssued(id: string, status: string, withPdf: boolean) {
    const now = new Date();
    await db.insert(schema.itemShipmentInstructions).values({
      id,
      partnerId: "PARTNER1",
      warehouseId: "WH1",
      instructedShipDate: now,
      status,
      createdBy: "EMP001",
      createdAt: now,
    });
    if (withPdf) {
      await db.insert(schema.shipmentInstructionAttachments).values({
        id: `ATT-${id}`,
        instructionId: id,
        fileName: "shipment.pdf",
        attachmentR2Path: `x/${id}.pdf`,
        storageType: "R2",
        fileType: "PDF",
        uploadedById: "EMP001",
        uploadedAt: now,
      });
    }
  }

  it("POST /:id/cancel の成功の応答は instructionCancelResponseSchema に合う", async () => {
    await seedIssued("SI-CANCEL", "APPROVED", false);
    const res = await call("/SI-CANCEL/cancel", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(instructionCancelResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/cancel は取消できない状態(未承認)なら 400 を返す(成功の形は検査しない)", async () => {
    await seedIssued("SI-UNAPPROVED", "UNAPPROVED", false);
    const res = await call("/SI-UNAPPROVED/cancel", { method: "POST" });
    expect(res.status).toBe(400);
  });

  it("POST /:id/send-email の応答(送信の予約)は successMessageResponseSchema に合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ site_url: "https://sms.example.com" }));
    await seedIssued("SI-MAIL1", "APPROVED", true);
    const res = await postJson("/SI-MAIL1/send-email", { recipientEmail: "to@example.com" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-send-email: 全件送れた時の応答は instructionBulkEmailResponseSchema に合う(success: true)", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ site_url: "https://sms.example.com" }));
    await db.update(schema.warehouses).set({ email: "wh1@example.com" }).where(eq(schema.warehouses.id, "WH1"));
    await seedIssued("SI-BULK1", "APPROVED", true);
    const res = await postJson("/bulk-send-email", { ids: ["SI-BULK1"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect((body as { success: boolean }).success).toBe(true);
    expect(v.safeParse(instructionBulkEmailResponseSchema, body).success).toBe(true);
  });

  it("POST /bulk-send-email: 一部が失敗した時の応答は instructionBulkEmailResponseSchema に合う(success: false・FAILED の件つき)", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ site_url: "https://sms.example.com" }));
    await db.update(schema.warehouses).set({ email: "wh1@example.com" }).where(eq(schema.warehouses.id, "WH1"));
    await seedIssued("SI-BULK2", "APPROVED", true);
    await seedIssued("SI-BULK3", "APPROVED", false);
    const res = await postJson("/bulk-send-email", { ids: ["SI-BULK2", "SI-BULK3", "SI-NOPE"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect((body as { success: boolean }).success).toBe(false);
    expect(v.safeParse(instructionBulkEmailResponseSchema, body).success).toBe(true);
  });
});

// 書類のダウンロード用 OTP の発行(download-request)の応答(検査フラグ on)
describe("出荷指示書のダウンロード用OTP発行の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /:id/download-request/:attachmentId の応答は successMessageResponseSchema に合う", async () => {
    const at = new Date();
    await db.insert(schema.warehouses).values({ id: "WH-DL-SI", name: "DL外部倉庫", warehouseType: "EXTERNAL", email: "wh-dl-si@example.com", createdBy: "EMP001", createdAt: at, updatedBy: "EMP001", updatedAt: at });
    await db.insert(schema.itemShipmentInstructions).values({ id: "SI-DL", partnerId: "PARTNER1", warehouseId: "WH-DL-SI", instructedShipDate: at, status: "APPROVED", createdBy: "EMP001", createdAt: at });
    await db.insert(schema.shipmentInstructionAttachments).values({ id: "ATT-SI-DL", instructionId: "SI-DL", fileName: "shipment-dl.pdf", storageType: "R2", attachmentR2Path: "shipment-instructions/SI-DL/generated.pdf", fileType: "PDF", uploadedById: "EMP001", uploadedAt: at });
    await env.SHIPMENT_INSTRUCTIONS_BUCKET.put("shipment-instructions/SI-DL/generated.pdf", "dummy-pdf-content", { httpMetadata: { contentType: "application/pdf" } });
    const res = await call("/download-request/SI-DL/ATT-SI-DL", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

// 差戻し後の修正・再申請(PUT /:id)の応答(検査フラグ on)
describe("出荷指示の修正・再申請の応答が shared の定義に合う(検査フラグ on)", () => {
  it("PUT /:id の応答は shipmentInstructionSubmitResponseSchema に合う", async () => {
    const at = new Date();
    await db.insert(schema.itemShipmentInstructions).values({
      id: "SI-REMANDED",
      partnerId: "PARTNER1",
      warehouseId: "WH2",
      instructedShipDate: at,
      status: "REMANDED",
      createdBy: "EMP001",
      createdAt: at,
    });
    const res = await call("/SI-REMANDED", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(createBody),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(shipmentInstructionSubmitResponseSchema, await res.json()).success).toBe(true);
  });
});
