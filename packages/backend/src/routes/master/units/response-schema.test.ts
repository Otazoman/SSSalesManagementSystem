import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { unitsRouter as unitsRouterBase } from "./index";
import { unitListResponseSchema, registerUnitResponseSchema } from "shared/master/units";
import { successMessageResponseSchema } from "shared/validation/success-message";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階C(テスト時の検査): 単位マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const unitsRouter = asUserWithScreenPermissions(unitsRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.unitConversions);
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
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await unitsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("単位マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerUnitResponseSchema に合う", async () => {
    const res = await postJson("/register", { code: "BOX", name: "箱" });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerUnitResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は unitListResponseSchema に合う(1件あり・無し)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(unitListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", { code: "BOX", name: "箱" });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(unitListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は unitListResponseSchema に合う", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(unitListResponseSchema, body).success).toBe(true);
  });

  it("DELETE /:code の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    // 削除は無効化(suspended)済みの単位だけ可能
    expect((await call("/BOX/suspend", { method: "POST" })).status).toBe(200);
    const res = await call("/BOX", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register (CSV取込) の応答は successMessageResponseSchema に合う(取込あり・ファイル無し)", async () => {
    const form = new FormData();
    form.append("file", new File(["code,name\nBOX,箱\n"], "units.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("単位マスタの更新・無効化の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("PUT /:code の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    const res = await call("/BOX", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "箱(改)", status: "active" }) });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:code/suspend の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    const res = await call("/BOX/suspend", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

});
