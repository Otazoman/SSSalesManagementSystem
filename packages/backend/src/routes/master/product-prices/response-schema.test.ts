import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { productPricesRouter as productPricesRouterBase } from "./index";
import {
  productPriceListResponseSchema,
  registerProductPriceResponseSchema,
} from "shared/master/product-prices";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 特値・単価マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const productPricesRouter = asUserWithScreenPermissions(productPricesRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.itemPrices);
  await db.delete(schema.itemStructures);
  await db.delete(schema.itemAttachments);
  await db.delete(schema.items);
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
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
  await db.insert(schema.items).values({
    id: "ITEM-A",
    name: "品目A",
    baseUnitCode: "PCS",
    status: "active",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await productPricesRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const sendJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("特値・単価マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register(新規)の応答は registerProductPriceResponseSchema に合う", async () => {
    const res = await sendJson("/register", { itemId: "ITEM-A", priceType: "SALES", unitPrice: 100 });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerProductPriceResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (マスタ管理モード・配列)の応答は productPriceListResponseSchema に合う", async () => {
    await sendJson("/register", { itemId: "ITEM-A", priceType: "SALES", unitPrice: 100 });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(productPriceListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は productPriceListResponseSchema に合う", async () => {
    await sendJson("/register", { itemId: "ITEM-A", priceType: "SALES", unitPrice: 100 });
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(productPriceListResponseSchema, body).success).toBe(true);
  });

  it("GET /?quantity(計算モード)の応答は productPriceListResponseSchema に合う", async () => {
    await sendJson("/register", { itemId: "ITEM-A", priceType: "SALES", unitPrice: 100 });
    const res = await call("/?itemId=ITEM-A&priceType=SALES&quantity=1");
    expect(res.status).toBe(200);
    expect(v.safeParse(productPriceListResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    // 削除は無効化(suspended)済みの単価設定だけ可能(既存の index.test.ts と同じ手順)
    await sendJson("/register", { itemId: "ITEM-A", priceType: "SALES", unitPrice: 100 });
    const list = (await (await call("/?itemId=ITEM-A")).json()) as { id: string }[];
    const id = list[0].id;
    await sendJson("/register", { id, itemId: "ITEM-A", priceType: "SALES", unitPrice: 100, status: "suspended" });
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register (CSV取込) (ヘッダーのみ) の応答は successMessageResponseSchema に合う", async () => {
    const form = new FormData();
    form.append("file", new File(["id,itemId,priceType,partnerId,unitPrice,quantityFrom,quantityTo,validFrom,validTo,status,memo\n"], "prices.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
