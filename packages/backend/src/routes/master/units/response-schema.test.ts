import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { unitsRouter as unitsRouterBase } from "./index";
import { unitListResponseSchema, registerUnitResponseSchema } from "shared/master/units";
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
});
