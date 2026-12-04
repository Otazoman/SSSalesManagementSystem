import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { businessLocationsRouter as businessLocationsRouterBase } from "./index";
import {
  businessLocationListResponseSchema,
  registerBusinessLocationResponseSchema,
} from "shared/master/business-locations";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 営業拠点マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// あわせて、status の入力・CSV 取込で3つ以外の値を断ることを確かめる。
const businessLocationsRouter = asUserWithScreenPermissions(businessLocationsRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.businessLocations);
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
  const res = await businessLocationsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("営業拠点マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerBusinessLocationResponseSchema に合う", async () => {
    const res = await postJson("/register", { id: "BL1", name: "東京営業所" });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerBusinessLocationResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列・{data,pagination})の応答は businessLocationListResponseSchema に合う", async () => {
    const empty = await call("/");
    expect(v.safeParse(businessLocationListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", { id: "BL1", name: "東京営業所" });
    const arr = await call("/");
    expect(arr.status).toBe(200);
    const arrBody = await arr.json();
    expect(Array.isArray(arrBody)).toBe(true);
    expect(v.safeParse(businessLocationListResponseSchema, arrBody).success).toBe(true);

    const paged = await call("/?page=1&limit=10");
    const pagedBody = await paged.json();
    expect(pagedBody).toHaveProperty("pagination");
    expect(v.safeParse(businessLocationListResponseSchema, pagedBody).success).toBe(true);
  });
});

describe("営業拠点の status は active・temporary・suspended の3つだけ受け付ける", () => {
  it("登録で status に3つ以外を送ると 400", async () => {
    const res = await postJson("/register", { id: "BL2", name: "拠点2", status: "deleted" });
    expect(res.status).toBe(400);
  });

  it("更新で status に3つ以外を送ると 400 で、既存の行は変わらない", async () => {
    await postJson("/register", { id: "BL3", name: "拠点3" });
    const before = await db.select().from(schema.businessLocations).where(eq(schema.businessLocations.id, "BL3")).get();
    const res = await call("/BL3", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "拠点3", status: "deleted" }),
    });
    expect(res.status).toBe(400);
    const after = await db.select().from(schema.businessLocations).where(eq(schema.businessLocations.id, "BL3")).get();
    expect(after?.status).toBe(before?.status);
  });

  it("CSV で3つ以外の status の行があると、全行とも書き込まず 400", async () => {
    const csv = "id,name,status\nCSV1,拠点A,active\nCSV2,拠点B,bogus\n";
    const res = await postJson("/bulk-register", { csvData: csv });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain("3行目");
    const rows = await db.select().from(schema.businessLocations).all();
    expect(rows.length).toBe(0);
  });

  it("POST /:id/suspend の後の DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { id: "BL1", name: "東京営業所" });
    expect((await call("/BL1/suspend", { method: "POST" })).status).toBe(200);
    const res = await call("/BL1", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register (CSV取込) の応答は successMessageResponseSchema に合う", async () => {
    const csvData = ["id,name,postalCode,address,phoneNumber,status,memo", "BL-CSV-1,CSV拠点,,,,active,"].join("\n");
    const res = await call("/bulk-register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csvData }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("営業拠点マスタの更新・無効化の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("PUT /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { id: "BL2", name: "拠点2" });
    const res = await call("/BL2", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "拠点2(改)" }) });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { id: "BL2", name: "拠点2" });
    const res = await call("/BL2/suspend", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

});
