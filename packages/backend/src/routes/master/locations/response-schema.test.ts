import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { locationsRouter as locationsRouterBase } from "./index";
import { locationListResponseSchema, registerLocationResponseSchema } from "shared/master/locations";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階C(テスト時の検査): ロケーションマスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const locationsRouter = asUserWithScreenPermissions(locationsRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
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
  await db.insert(schema.warehouses).values({
    id: "WH1",
    name: "倉庫1",
    email: null,
    status: "active",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await locationsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("ロケーションマスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerLocationResponseSchema に合う", async () => {
    const res = await postJson("/register", { id: "LOC1", warehouseId: "WH1", name: "棚A" });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerLocationResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は locationListResponseSchema に合う(0件・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(locationListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", { id: "LOC1", warehouseId: "WH1", name: "棚A" });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(locationListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は locationListResponseSchema に合う", async () => {
    await postJson("/register", { id: "LOC1", warehouseId: "WH1", name: "棚A" });
    const res = await call("/?warehouseId=WH1&page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(locationListResponseSchema, body).success).toBe(true);
  });

  it("POST /:id/suspend の後の DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { id: "LOC1", warehouseId: "WH1", name: "棚A" });
    expect((await call("/LOC1/suspend", { method: "POST" })).status).toBe(200);
    const res = await call("/LOC1", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register (CSV取込) の応答は successMessageResponseSchema に合う", async () => {
    const form = new FormData();
    form.append("file", new File(["id,warehouseId,name,status,memo\nLOC2,WH1,棚B,active,通常棚"], "locations.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("ロケーションマスタの更新・無効化の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("PUT /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { id: "LOC1", warehouseId: "WH1", name: "棚A" });
    const res = await call("/LOC1", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ warehouseId: "WH1", name: "棚A(改)", status: "active" }) });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { id: "LOC1", warehouseId: "WH1", name: "棚A" });
    const res = await call("/LOC1/suspend", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

});
