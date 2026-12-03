import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { usersRouter } from "./index";
import { userListResponseSchema } from "shared/admin/users";

// TSK-019 段階D(テスト時の検査): ユーザー一覧の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// (ログイン・パスワード・セッションの処理は対象外。一覧の形だけを確かめる)
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.userRoles);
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

async function reqGet(path: string) {
  return usersRouter.request(path, { method: "GET" }, validatingEnv);
}

describe("ユーザー一覧の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / (配列)の応答は userListResponseSchema に合う(所属・権限なしのユーザー)", async () => {
    const res = await reqGet("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(userListResponseSchema, body).success).toBe(true);
  });

  it("所属・権限(relations)が付いたユーザーの一覧も userListResponseSchema に合う", async () => {
    await db.delete(schema.userRoles);
    await db.delete(schema.roles);
    await db.insert(schema.roles).values({ id: "sales", name: "営業", createdAt: new Date() });
    await db.insert(schema.userRoles).values({ userId: "user-001", roleId: "sales", departmentSurrogateId: null });

    const res = await reqGet("/");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ relations: unknown[] }>;
    expect(body[0].relations.length).toBeGreaterThan(0);
    expect(v.safeParse(userListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data,pagination})は userListResponseSchema に合う", async () => {
    const res = await reqGet("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(userListResponseSchema, body).success).toBe(true);
  });
});
