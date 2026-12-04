import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as v from "valibot";
import { userPreferencesRouter } from "./index";
import { signSessionToken } from "../../platform/auth/session-token";
import { userPreferencesResponseSchema } from "shared/user-preferences/user-preferences";

// TSK-019 段階D(テスト時の検査): 表示設定(GET / と PUT /)の応答が、shared の定義(valibot)に合うことを確かめる
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

beforeEach(async () => {
  await env.DB_UI.prepare("DELETE FROM user_preferences").run();
});

async function cookieFor(userId: string) {
  const token = await signSessionToken(
    {
      userId,
      employeeNumber: userId,
      name: "テスト",
      role: "user",
      deptName: "",
      companyName: "",
      isAuditEnabled: false,
    },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

async function call(path: string, init: RequestInit = {}, userId = "user-001") {
  const headers = new Headers(init.headers);
  headers.set("Cookie", await cookieFor(userId));
  const ctx = createExecutionContext();
  const res = await userPreferencesRouter.request(path, { ...init, headers }, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("表示設定の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / は未設定なら既定値、設定済みなら保存値が userPreferencesResponseSchema に合う", async () => {
    const defaults = await call("/");
    expect(defaults.status).toBe(200);
    expect(v.safeParse(userPreferencesResponseSchema, await defaults.json()).success).toBe(true);

    const saved = await call("/", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ themeMode: "dark", accentColor: "rose" }),
    });
    expect(saved.status).toBe(200);
    expect(v.safeParse(userPreferencesResponseSchema, await saved.json()).success).toBe(true);

    const reloaded = await call("/");
    expect(reloaded.status).toBe(200);
    expect(v.safeParse(userPreferencesResponseSchema, await reloaded.json()).success).toBe(true);
  });
});
