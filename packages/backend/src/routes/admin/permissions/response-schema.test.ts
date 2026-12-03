import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { permissionsRouter } from "./index";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 機能権限マスタの書き込み系の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.rolePermissions);
  await db.delete(schema.permissions);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.insert(schema.roles).values({ id: "sales", name: "営業", createdAt: new Date() });
  await db.insert(schema.permissions).values({
    id: "master_products:read",
    resource: "master_products",
    action: "read",
    name: "商品マスタ参照",
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await permissionsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("機能権限マスタの書き込み系の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("POST /bulk の応答は successMessageResponseSchema に合う", async () => {
    const res = await call("/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ id: "master_units:read", resource: "master_units", action: "read", name: "単位マスタ参照" }],
      }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /role/:roleId の応答は successMessageResponseSchema に合う", async () => {
    const res = await call("/role/sales", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ permissionIds: ["master_products:read"] }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register(ロール×権限のCSV取込)の応答は successMessageResponseSchema に合う", async () => {
    const form = new FormData();
    form.append(
      "file",
      new File(["role_id,permission_id\nsales,master_products:read\n"], "role_permissions.csv", { type: "text/csv" }),
    );
    const res = await call("/bulk-register", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
