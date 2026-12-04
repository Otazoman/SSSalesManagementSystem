import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { stockReceiptsRouter as stockReceiptsRouterBase } from "./index";
import {
  receiptDetailResponseSchema,
  receiptListResponseSchema,
  receiptSubmitResponseSchema,
} from "shared/inventory/receipts";
import * as v from "valibot";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { bulkMailResponseSchema } from "shared/validation/bulk-mail";
import { grantAllDocumentTypesToEmailTargets } from "../../../../test/support/contact-document-types";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 入庫の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const stockReceiptsRouter = asUserWithScreenPermissions(stockReceiptsRouterBase, INVENTORY_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.itemReceiptAttachments);
  await db.delete(schema.mailTemplateSettings);
  await db.delete(schema.partnerContacts);
  await db.delete(schema.stockTransactions);
  await db.delete(schema.stocks);
  await db.delete(schema.itemReceiptItems);
  await db.delete(schema.itemReceiptHeaders);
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
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await stockReceiptsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("入庫の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は receiptSubmitResponseSchema に合う", async () => {
    const res = await call("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        receivedDate: "2026-11-20",
        items: [{ itemId: "ITEM1", warehouseId: "WH1", locationId: "LOC1", quantity: 5 }],
      }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(receiptSubmitResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (一覧)の応答は receiptListResponseSchema に合う", async () => {
    await call("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        receivedDate: "2026-11-20",
        items: [{ itemId: "ITEM1", warehouseId: "WH1", locationId: "LOC1", quantity: 5 }],
      }),
    });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(receiptListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は receiptDetailResponseSchema に合う", async () => {
    const created = await call("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        receivedDate: "2026-11-20",
        items: [{ itemId: "ITEM1", warehouseId: "WH1", locationId: "LOC1", quantity: 5 }],
      }),
    });
    const { headerId } = (await created.json()) as { headerId: string };
    const res = await call(`/${headerId}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(receiptDetailResponseSchema, body).success).toBe(true);
  });

  it("POST /bulk-register (CSV取込) の応答は successMessageResponseSchema に合う", async () => {
    const res = await call("/bulk-register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        csvData:
          "receivedDate,supplierInvoiceNumber,memo,itemId,warehouseId,locationId,lotNumber,quantity\n" +
          "2026-08-20,,CSV取込,ITEM1,WH1,LOC1,LOT-A,6\n",
      }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

// 入庫の修正・再申請(PUT /:id)と、検収書メールの送信(一括・個別)の応答
describe("入庫の修正・再申請と検収書メールの応答が shared の定義に合う(検査フラグ on)", () => {
  const SEND_PARTNER = "P-RS-SEND";
  const SEND_PARTNER_NO_CONTACT = "P-RS-NOCONTACT";
  const CONTACT_MAIL = "supplier-rs@example.com";

  async function seedSendable() {
    const at = new Date();
    const audit = { createdBy: "EMP001", createdAt: at, updatedBy: "EMP001", updatedAt: at };
    await db.insert(schema.partners).values([
      { id: SEND_PARTNER, name: "検収送信仕入先", ...audit },
      { id: SEND_PARTNER_NO_CONTACT, name: "連絡先なし仕入先", ...audit },
    ]);
    await db.insert(schema.partnerContacts).values({
      id: "PC-RS-1",
      partnerId: SEND_PARTNER,
      contactType: "PURCHASE",
      name: "仕入担当",
      email: CONTACT_MAIL,
      isEmailTarget: true,
      status: "active",
      ...audit,
    });
    await grantAllDocumentTypesToEmailTargets(env.DB);
    await db.insert(schema.mailTemplateSettings).values({
      id: "acceptance_inspection",
      name: "検収書",
      subjectTemplate: "【{company_name}】検収書のご送付について({doc_id})",
      bodyTemplate: "{company_name}\n\n検収書をお送りいたします。",
      updatedAt: at,
    });
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ site_url: "https://sms.example.com", company_name: "テスト株式会社" }));
    await db.insert(schema.itemReceiptHeaders).values([
      { id: "RS-SEND-OK", partnerId: SEND_PARTNER, receivedDate: at, status: "APPROVED", createdBy: "EMP001", createdAt: at },
      { id: "RS-SEND-NOCONTACT", partnerId: SEND_PARTNER_NO_CONTACT, receivedDate: at, status: "APPROVED", createdBy: "EMP001", createdAt: at },
    ]);
    for (const hid of ["RS-SEND-OK", "RS-SEND-NOCONTACT"]) {
      const path = `inventory-documents/acceptance-inspections/${hid}/acceptance_inspection.pdf`;
      await env.SYSTEM_BUCKET.put(path, "dummy-acceptance-inspection-pdf", { httpMetadata: { contentType: "application/pdf" } });
      await db.insert(schema.itemReceiptAttachments).values({
        id: `ATT-${hid}`,
        receiptHeaderId: hid,
        receiptItemId: null,
        fileName: `検収書_${hid}.pdf`,
        storageType: "R2",
        attachmentR2Path: path,
        fileType: "PDF",
        uploadedById: "EMP001",
        uploadedAt: at,
      });
    }
  }

  it("PUT /:id(差戻し後の再申請)の応答は receiptSubmitResponseSchema に合う", async () => {
    const at = new Date();
    await db.insert(schema.partners).values({ id: "P-RS-REMAND", name: "差戻し仕入先", createdBy: "EMP001", createdAt: at, updatedBy: "EMP001", updatedAt: at });
    await db.insert(schema.itemReceiptHeaders).values({
      id: "RS-REMANDED",
      partnerId: "P-RS-REMAND",
      receivedDate: at,
      status: "REMANDED",
      createdBy: "EMP001",
      createdAt: at,
    });
    const res = await call("/RS-REMANDED", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        receivedDate: "2026-11-21",
        items: [{ itemId: "ITEM1", warehouseId: "WH1", locationId: "LOC1", quantity: 3 }],
      }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(receiptSubmitResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-send-email: 全件配信できた時の応答は bulkMailResponseSchema に合う", async () => {
    await seedSendable();
    const res = await call("/bulk-send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ receiptIds: ["RS-SEND-OK"] }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(bulkMailResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-send-email: 連絡先が無い入庫が混ざる時の応答も bulkMailResponseSchema に合う(FAILED の件つき)", async () => {
    await seedSendable();
    const res = await call("/bulk-send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ receiptIds: ["RS-SEND-OK", "RS-SEND-NOCONTACT"] }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(bulkMailResponseSchema, body).success).toBe(true);
    const statuses = (body as { results: Array<{ id: string; status: string }> }).results.map((r) => `${r.id}:${r.status}`).sort();
    expect(statuses).toEqual(["RS-SEND-NOCONTACT:FAILED", "RS-SEND-OK:PENDING"]);
  });

  it("POST /:id/send-email(個別)の応答は successMessageResponseSchema に合う", async () => {
    await seedSendable();
    const res = await call("/RS-SEND-OK/send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipientEmail: "custom-rs@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /download-request/:id/:attachmentId の応答は successMessageResponseSchema に合う", async () => {
    await seedSendable();
    const res = await call("/download-request/RS-SEND-OK/ATT-RS-SEND-OK", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "partner-rs@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
