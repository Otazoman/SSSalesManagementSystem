import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../db/schema";
import { signSessionToken } from "../../platform/auth/session-token";
import { authRouter } from "./index";
import { authProfileResponseSchema } from "shared/auth/profile";

// GET /profile の応答が、shared の定義(valibot)に合うことを確かめる(ENABLE_RESPONSE_VALIDATION="true")
const db = drizzle(env.DB, { schema });
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

beforeEach(async () => {
  await db.delete(schema.userLoginStates);
  await db.delete(schema.userRoles);
  await db.delete(schema.departments);
  await db.delete(schema.roles);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.delete("config");
  const now = new Date();
  await db.insert(schema.users).values({
    id: "user-1",
    employeeNumber: "EMP-user-1",
    email: "user-1@example.com",
    name: "山田太郎",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
});

describe("GET /profile の応答が shared の定義に合う(検査フラグ on)", () => {
  it("ログイン中なら 200 で、authProfileResponseSchema に合う", async () => {
    const token = await signSessionToken(
      {
        userId: "user-1",
        employeeNumber: "EMP-user-1",
        name: "山田太郎",
        role: "admin",
        deptName: "全社共通",
        companyName: "サンプル会社",
        isAuditEnabled: false,
      },
      await env.SESSION_SECRET.get(),
      3600,
    );
    const res = await authRouter.request(
      "/profile",
      { headers: { Cookie: `session_token=${token}` } },
      validatingEnv,
    );
    expect(res.status).toBe(200);
    expect(v.safeParse(authProfileResponseSchema, await res.json()).success).toBe(true);
  });
});
