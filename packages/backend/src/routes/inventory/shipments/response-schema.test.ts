import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { stockShipmentsRouter as stockShipmentsRouterBase } from "./index";
import {
  shipmentDetailResponseSchema,
  shipmentListResponseSchema,
  shipmentSubmitResponseSchema,
} from "shared/inventory/shipments";
import * as v from "valibot";
import { shipmentBulkImportResponseSchema } from "shared/inventory/shipments";
import { reportPdfSaveResponseSchema, reportPdfSourceSchema } from "shared/report/pdf";
import { bulkMailResponseSchema } from "shared/validation/bulk-mail";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { grantAllDocumentTypesToEmailTargets } from "../../../../test/support/contact-document-types";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 出庫の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const stockShipmentsRouter = asUserWithScreenPermissions(stockShipmentsRouterBase, INVENTORY_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.mailTemplateSettings);
  await db.delete(schema.partnerContacts);
  await db.delete(schema.stockTransactions);
  await db.delete(schema.stocks);
  await db.delete(schema.itemShipmentItems);
  await db.delete(schema.itemShipmentHeaders);
  await db.delete(schema.locations);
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
  await db.insert(schema.locations).values({
    id: "LOC1",
    warehouseId: "WH1",
    name: "A-1",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.stocks).values({
    id: "STOCK1",
    itemId: "ITEM1",
    warehouseId: "WH1",
    locationId: "LOC1",
    lotNumber: "NONE",
    accountCode: "ACC1",
    qualityStatus: "NORMAL",
    quantity: 10,
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await stockShipmentsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("出庫の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は shipmentSubmitResponseSchema に合う", async () => {
    const res = await call("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shippedDate: "2026-11-20",
        items: [{ itemId: "ITEM1", locationId: "LOC1", quantity: 2 }],
      }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(shipmentSubmitResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (一覧)の応答は shipmentListResponseSchema に合う", async () => {
    await call("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shippedDate: "2026-11-20",
        items: [{ itemId: "ITEM1", locationId: "LOC1", quantity: 2 }],
      }),
    });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(shipmentListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は shipmentDetailResponseSchema に合う", async () => {
    const created = await call("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shippedDate: "2026-11-20",
        items: [{ itemId: "ITEM1", locationId: "LOC1", quantity: 2 }],
      }),
    });
    const { headerId } = (await created.json()) as { headerId: string };
    const res = await call(`/${headerId}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(shipmentDetailResponseSchema, body).success).toBe(true);
  });
});

// CSV一括取込・再申請(PUT /:id)・納品書メール(一括・個別)の応答
describe("出庫の CSV 取込・再申請・納品書メールの応答が shared の定義に合う(検査フラグ on)", () => {
  const csvPost = (csvData: string) =>
    call("/bulk-register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csvData }) });
  const jsonPost = (path: string, body: unknown) =>
    call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("POST /bulk-register(CSV取込)の成功の応答は shipmentBulkImportResponseSchema に合う", async () => {
    const res = await csvPost(
      "shippedDate,memo,locationId,itemId,quantity,lotNumber,qualityStatus\n2026-08-20,CSV取込,LOC1,ITEM1,3,,\n",
    );
    expect(res.status).toBe(200);
    expect(v.safeParse(shipmentBulkImportResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register: データ行が無い CSV は 400(成功の形は検査しない)", async () => {
    const res = await csvPost("shippedDate,memo,locationId,itemId,quantity,lotNumber,qualityStatus\n");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("データ行");
  });

  it("PUT /:id(差戻し後の再申請)の応答は shipmentSubmitResponseSchema に合う", async () => {
    const at = new Date();
    await db.insert(schema.itemShipmentHeaders).values({
      id: "SH-REMANDED",
      shippedDate: at,
      status: "REMANDED",
      createdBy: "EMP001",
      createdAt: at,
    });
    const res = await call("/SH-REMANDED", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shippedDate: "2026-11-21",
        items: [{ itemId: "ITEM1", locationId: "LOC1", quantity: 2 }],
      }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(shipmentSubmitResponseSchema, await res.json()).success).toBe(true);
  });

  describe("納品書メール送信", () => {
    async function seedMail() {
      const at = new Date();
      const audit = { createdBy: "EMP001", createdAt: at, updatedBy: "EMP001", updatedAt: at };
      await db.insert(schema.partners).values([
        { id: "P-SM-SEND", name: "納品書送信先", ...audit },
        { id: "P-SM-NOCONTACT", name: "連絡先なし", ...audit },
      ]);
      await db.insert(schema.partnerContacts).values({
        id: "PC-SM-1",
        partnerId: "P-SM-SEND",
        contactType: "SALES",
        name: "担当者",
        email: "partner-sm@example.com",
        isEmailTarget: true,
        status: "active",
        ...audit,
      });
      await grantAllDocumentTypesToEmailTargets(env.DB);
      await db.insert(schema.mailTemplateSettings).values({
        id: "sales_invoice",
        name: "納品書",
        subjectTemplate: "【{company_name}】納品書のご送付について({doc_id})",
        bodyTemplate: "{company_name}\n\n納品書をお送りいたします。",
        updatedAt: at,
      });
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({ site_url: "https://sms.example.com", company_name: "テスト株式会社" }));
      await db.insert(schema.itemShipmentHeaders).values([
        { id: "SH-SM-OK", partnerId: "P-SM-SEND", shippedDate: at, status: "APPROVED", deliveryNoteR2Path: "inventory-documents/delivery-notes/SH-SM-OK/delivery_note.pdf", createdBy: "EMP001", createdAt: at },
        { id: "SH-SM-NOCONTACT", partnerId: "P-SM-NOCONTACT", shippedDate: at, status: "APPROVED", deliveryNoteR2Path: "inventory-documents/delivery-notes/SH-SM-NOCONTACT/delivery_note.pdf", createdBy: "EMP001", createdAt: at },
      ]);
    }

    it("POST /bulk-send-email: 全件配信できた時の応答は bulkMailResponseSchema に合う", async () => {
      await seedMail();
      const res = await jsonPost("/bulk-send-email", { shipmentHeaderIds: ["SH-SM-OK"] });
      expect(res.status).toBe(200);
      expect(v.safeParse(bulkMailResponseSchema, await res.json()).success).toBe(true);
    });

    it("POST /bulk-send-email: 連絡先が無い出庫が混ざる時の応答も bulkMailResponseSchema に合う(FAILED の件つき)", async () => {
      await seedMail();
      const res = await jsonPost("/bulk-send-email", { shipmentHeaderIds: ["SH-SM-OK", "SH-SM-NOCONTACT"] });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(v.safeParse(bulkMailResponseSchema, body).success).toBe(true);
      const statuses = (body as { results: Array<{ id: string; status: string }> }).results.map((r) => `${r.id}:${r.status}`).sort();
      expect(statuses).toEqual(["SH-SM-NOCONTACT:FAILED", "SH-SM-OK:PENDING"]);
    });

    it("POST /:id/send-email(個別)の応答は successMessageResponseSchema に合う", async () => {
      await seedMail();
      const res = await jsonPost("/SH-SM-OK/send-email", { recipientEmail: "custom-sm@example.com" });
      expect(res.status).toBe(200);
      expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
    });
  });
});

// 納品書のダウンロード用 OTP の発行(download-request)の応答(検査フラグ on)
describe("納品書のダウンロード用OTP発行の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /:id/download-request/:attachmentId の応答は successMessageResponseSchema に合う", async () => {
    const at = new Date();
    const audit = { createdBy: "EMP001", createdAt: at, updatedBy: "EMP001", updatedAt: at };
    await db.insert(schema.partners).values({ id: "P-DL-SH", name: "納品書DL得意先", ...audit });
    await db.insert(schema.partnerContacts).values({
      id: "PC-DL-SH",
      partnerId: "P-DL-SH",
      contactType: "SALES",
      name: "担当者",
      email: "partner-dl-sh@example.com",
      isEmailTarget: true,
      status: "active",
      ...audit,
    });
    await grantAllDocumentTypesToEmailTargets(env.DB);
    const path = "inventory-documents/delivery-notes/SH-DL/delivery_note.pdf";
    await env.SYSTEM_BUCKET.put(path, "dummy-delivery-note-pdf", { httpMetadata: { contentType: "application/pdf" } });
    await db.insert(schema.itemShipmentHeaders).values({ id: "SH-DL", partnerId: "P-DL-SH", shippedDate: at, status: "APPROVED", deliveryNoteR2Path: path, ...audit });
    const res = await call("/download-request/SH-DL/SH-DL", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

// PERF-07 B-3・B-4: 納品書 PDF をブラウザで作る API(GET /:id/pdf-source・POST /:id/pdf)の応答が shared の定義に合う
describe("納品書 PDF の応答が shared の定義に合う(検査フラグ on)", () => {
  async function seedApprovedShipment() {
    const at = new Date();
    const audit = { createdBy: "EMP001", createdAt: at, updatedBy: "EMP001", updatedAt: at };
    await db.insert(schema.partners).values({ id: "P-PDF", name: "納品書の得意先", address: "東京都千代田区1-1", ...audit });
    await db.insert(schema.itemShipmentHeaders).values({
      id: "SH-PDF",
      partnerId: "P-PDF",
      shippedDate: at,
      status: "APPROVED",
      createdBy: "EMP001",
      createdAt: at,
    });
    await db.insert(schema.itemShipmentItems).values({
      id: "SHI-PDF-1",
      shipmentHeaderId: "SH-PDF",
      itemId: "ITEM1",
      warehouseId: "WH1",
      locationId: "LOC1",
      lotNumber: "NONE",
      qualityStatus: "NORMAL",
      shippedQuantity: 2,
      accountCode: "ACC1",
    });
  }

  it("GET /:id/pdf-source の応答は reportPdfSourceSchema に合う", async () => {
    await seedApprovedShipment();
    const res = await call("/SH-PDF/pdf-source");
    expect(res.status).toBe(200);
    expect(v.safeParse(reportPdfSourceSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/pdf(ブラウザで作った PDF の保存)の応答は reportPdfSaveResponseSchema に合う", async () => {
    await seedApprovedShipment();
    const form = new FormData();
    form.append("file", new Blob(["%PDF-1.4 test"], { type: "application/pdf" }), "delivery_note.pdf");
    const res = await call("/SH-PDF/pdf", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(reportPdfSaveResponseSchema, await res.json()).success).toBe(true);
  });
});
