import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { rolesRouter } from "./index";
import { roleListResponseSchema } from "shared/admin/roles";

// TSK-019 段階D(テスト時の検査): ロールマスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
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

async function reqJson(path: string, method: string, body?: unknown) {
  return rolesRouter.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined },
    validatingEnv,
  );
}

describe("ロールマスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / (配列)の応答は roleListResponseSchema に合う(0件・1件あり)", async () => {
    const empty = await reqJson("/", "GET");
    expect(empty.status).toBe(200);
    expect(v.safeParse(roleListResponseSchema, await empty.json()).success).toBe(true);

    const created = await reqJson("/register", "POST", { id: "Sales", name: "営業", description: "説明" });
    expect(created.status).toBe(200);
    const res = await reqJson("/", "GET");
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(roleListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data,pagination})は roleListResponseSchema に合う", async () => {
    await reqJson("/register", "POST", { id: "sales", name: "営業" });
    const res = await reqJson("/?page=1&limit=10", "GET");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(roleListResponseSchema, body).success).toBe(true);
  });
});
