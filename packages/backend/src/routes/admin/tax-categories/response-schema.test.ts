import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { taxCategoriesRouter } from "./index";
import {
  taxCategoryListResponseSchema,
  taxCategoryMessageResponseSchema,
} from "shared/master/tax-categories";
import * as v from "valibot";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 消費税区分マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.items);
  await db.delete(schema.taxCategories);
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await taxCategoriesRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, method: string, body: unknown) =>
  call(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const payload = {
  code: "TAX_TEST",
  name: "テスト税区分",
  taxType: "STANDARD",
  taxRate: 0.1,
  validFrom: "2019-10-01",
  validTo: null,
};

describe("消費税区分マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は taxCategoryMessageResponseSchema に合う", async () => {
    const res = await postJson("/register", "POST", payload);
    expect(res.status).toBe(200);
    expect(v.safeParse(taxCategoryMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT / の応答は taxCategoryMessageResponseSchema に合う", async () => {
    await postJson("/register", "POST", payload);
    const res = await postJson("/", "PUT", { ...payload, name: "変更後" });
    expect(res.status).toBe(200);
    expect(v.safeParse(taxCategoryMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は taxCategoryListResponseSchema に合う(0件・1件)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(taxCategoryListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", "POST", payload);
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(taxCategoryListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は taxCategoryListResponseSchema に合う", async () => {
    await postJson("/register", "POST", payload);
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(taxCategoryListResponseSchema, body).success).toBe(true);
  });
});

describe("消費税区分マスタの削除・CSV取込の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("DELETE /:code の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", "POST", payload);
    const res = await call(`/${payload.code}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register の応答は successMessageResponseSchema に合う", async () => {
    const form = new FormData();
    form.append(
      "file",
      new File(["code,name,taxType,taxRate,validFrom,validTo\nTAX_CSV,CSV税区分,STANDARD,0.1,2019-10-01,\n"], "tax.csv", {
        type: "text/csv",
      }),
    );
    const res = await call("/bulk-register", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
