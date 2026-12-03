import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { accountsRouter as accountsRouterBase } from "./index";
import { accountListResponseSchema, registerAccountResponseSchema } from "shared/master/accounts";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 勘定科目マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const accountsRouter = asUserWithScreenPermissions(accountsRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.accounts);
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
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await accountsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("勘定科目マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerAccountResponseSchema に合う", async () => {
    const res = await postJson("/register", { code: "1000", name: "現金" });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerAccountResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は accountListResponseSchema に合う(0件・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(accountListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", { code: "1000", name: "現金" });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(accountListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data,pagination})は accountListResponseSchema に合う", async () => {
    await postJson("/register", { code: "1000", name: "現金" });
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(accountListResponseSchema, body).success).toBe(true);
  });

  it("POST /:code/suspend の後の DELETE /:code の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { code: "1000", name: "現金" });
    expect((await call("/1000/suspend", { method: "POST" })).status).toBe(200);
    const res = await call("/1000", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register (CSV一括同期) の応答は successMessageResponseSchema に合う", async () => {
    const form = new FormData();
    form.append("file", new File(["code,name\n2000,預金\n"], "accounts.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("勘定科目マスタの更新・無効化の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("PUT /:code の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { code: "1000", name: "現金" });
    const res = await call("/1000", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "現金(改)" }) });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:code/suspend の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { code: "1000", name: "現金" });
    const res = await call("/1000/suspend", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

});
