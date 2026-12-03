import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { productsRouter as productsRouterBase } from "./index";
import {
  productListResponseSchema,
  registerProductResponseSchema,
  productMessageResponseSchema,
} from "shared/master/products";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { attachmentUploadResponseSchema } from "shared/master/products";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 品目マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const productsRouter = asUserWithScreenPermissions(productsRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.stocks);
  await db.delete(schema.itemPrices);
  await db.delete(schema.itemStructures);
  await db.delete(schema.itemAttachments);
  await db.delete(schema.items);
  await db.delete(schema.units);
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
    code: "pcs",
    name: "個",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await productsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const sendJson = (path: string, body: unknown, method = "POST") =>
  call(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("品目マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerProductResponseSchema に合う", async () => {
    const res = await sendJson("/register", { id: "ITEM-A", name: "品目A" });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerProductResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /:id の応答は productMessageResponseSchema に合う", async () => {
    await sendJson("/register", { id: "ITEM-A", name: "品目A" });
    const res = await sendJson("/ITEM-A", { name: "品目A改", status: "active" }, "PUT");
    expect(res.status).toBe(200);
    expect(v.safeParse(productMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列・添付ファイル込み)の応答は productListResponseSchema に合う", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(productListResponseSchema, await empty.json()).success).toBe(true);

    await sendJson("/register", { id: "ITEM-A", name: "品目A" });
    const now = new Date();
    await db.insert(schema.itemAttachments).values({
      id: "att-001",
      itemId: "ITEM-A",
      fileName: "spec.pdf",
      storageType: "EXTERNAL",
      attachmentR2Path: null,
      externalUrl: "https://example.com/spec.pdf",
      fileType: "SPEC_SHEET",
      uploadedById: "EMP001",
      uploadedAt: now,
    });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(productListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は productListResponseSchema に合う", async () => {
    await sendJson("/register", { id: "ITEM-A", name: "品目A" });
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(productListResponseSchema, body).success).toBe(true);
  });
});

describe("品目マスタの添付アップロードの応答が attachmentUploadResponseSchema に合う(検査フラグ on)", () => {
  it("POST /upload の応答は attachmentUploadResponseSchema に合う", async () => {
    const form = new FormData();
    form.append("file", new File(["dummy"], "a.pdf", { type: "application/pdf" }));
    const res = await call("/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(attachmentUploadResponseSchema, await res.json()).success).toBe(true);
  });

});
