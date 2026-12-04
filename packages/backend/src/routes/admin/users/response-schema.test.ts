import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { usersRouter } from "./index";
import { userCountResponseSchema, userListResponseSchema } from "shared/admin/users";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { signSessionToken } from "../../../platform/auth/session-token";
import { hashPassword } from "../../../platform/auth/crypto";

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

// 以下は書き込み系の応答の形だけを確かめる(ログイン・パスワード・セッションの処理そのものは変更しない)
async function sessionCookieOf(userId: string) {
  const token = await signSessionToken(
    {
      userId,
      employeeNumber: userId,
      name: userId,
      role: "admin",
      deptName: "",
      companyName: "",
      isAuditEnabled: false,
    },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return { Cookie: `session_token=${token}` };
}

async function reqJson(path: string, method: string, body?: unknown, headers?: Record<string, string>) {
  return usersRouter.request(
    path,
    {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body ? JSON.stringify(body) : undefined,
    },
    validatingEnv,
  );
}

describe("ユーザー数の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET /count の応答は userCountResponseSchema に合う", async () => {
    const res = await reqGet("/count");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(userCountResponseSchema, body).success).toBe(true);
    expect(body).toEqual({ totalUsers: 1 });
  });
});

describe("ユーザーの書き込み系の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  beforeEach(async () => {
    await db.delete(schema.userRoles);
    await db.delete(schema.users);
    await db.insert(schema.roles).values([
      { id: "admin", name: "システム管理者", createdAt: new Date() },
      { id: "manager", name: "マネージャー", createdAt: new Date() },
    ]).onConflictDoNothing();
  });

  async function seedUser(id: string, employeeNumber: string, passwordHash = "hashed-initial") {
    const now = new Date();
    await db.insert(schema.users).values({
      id,
      employeeNumber,
      email: `${id}@example.com`,
      name: `ユーザー${id}`,
      passwordHash,
      createdAt: now,
      updatedAt: now,
    });
  }

  async function seedAdmin(id: string, employeeNumber: string) {
    await seedUser(id, employeeNumber);
    await db.insert(schema.userRoles).values({ userId: id, roleId: "admin", departmentSurrogateId: null });
  }

  it("POST /setup-admin の応答は successMessageResponseSchema に合う", async () => {
    await db.delete(schema.users);
    const res = await reqJson("/setup-admin", "POST", {
      setupToken: "test-setup-token",
      employeeNumber: "EMP-ADMIN",
      name: "初期管理者",
      email: "admin@example.com",
      password: "password123",
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /register の応答は successMessageResponseSchema に合う", async () => {
    const res = await reqJson("/register", "POST", {
      employeeNumber: "EMP-R1",
      name: "登録ユーザー",
      email: "reg1@example.com",
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /:id の応答は successMessageResponseSchema に合う", async () => {
    await seedAdmin("u-admin", "EMP-A");
    await seedUser("u-target", "EMP-T");
    const res = await reqJson(
      "/u-target",
      "PUT",
      { name: "変更後", email: "u-target@example.com" },
      await sessionCookieOf("u-admin"),
    );
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend の応答は successMessageResponseSchema に合う", async () => {
    await seedAdmin("u-admin", "EMP-A");
    await seedUser("u-target", "EMP-T");
    const res = await reqJson("/u-target/suspend", "POST", undefined, await sessionCookieOf("u-admin"));
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id/purge の応答は successMessageResponseSchema に合う", async () => {
    await seedAdmin("u-admin", "EMP-A");
    await seedUser("u-target", "EMP-T");
    const res = await reqJson("/u-target/purge", "DELETE", undefined, await sessionCookieOf("u-admin"));
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register の応答は successMessageResponseSchema に合う", async () => {
    const csv = [
      "employeeNumber,name,email,departmentId,roleId,passwordRaw",
      "EMP-9,CSVユーザー,csv-user@example.com,,,",
    ].join("\n");
    const formData = new FormData();
    formData.set("file", new File([csv], "users.csv", { type: "text/csv" }));
    const res = await usersRouter.request("/bulk-register", { method: "POST", body: formData }, validatingEnv);
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /change-password の応答は successMessageResponseSchema に合う", async () => {
    await seedUser("u-cp", "EMP-C", await hashPassword("old-password"));
    const res = await reqJson(
      "/change-password",
      "POST",
      { currentPassword: "old-password", newPassword: "new12345" },
      await sessionCookieOf("u-cp"),
    );
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /forgot-password の応答は successMessageResponseSchema に合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ site_url: "https://sms.example.com" }));
    const res = await reqJson("/forgot-password", "POST", { email: "nobody@example.com" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /reset-password-via-token の応答は successMessageResponseSchema に合う", async () => {
    await seedUser("u-rp", "EMP-RP");
    await env.COMPANY_SETTINGS.put("reset_token:valid-token-rp", "u-rp", { expirationTtl: 3600 });
    const res = await reqJson("/reset-password-via-token", "POST", {
      token: "valid-token-rp",
      newPassword: "new12345",
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
