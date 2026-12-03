import { describe, it, expect, vi } from "vitest";
import { env } from "cloudflare:test";
import * as v from "valibot";
import { companySettingsRouter } from "./index";
import { successMessageResponseSchema } from "shared/validation/success-message";

// テスト送信は実際のSMTPサーバーへ接続するため、テストでは送信関数だけを差し替える(応答の形を確かめるのが目的)
vi.mock("../../../platform/mail/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../platform/mail/mailer")>()),
  sendEmail: vi.fn(async () => undefined),
}));

// TSK-019 段階D(テスト時の検査): 会社設定の書き込み系の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

function jsonRequest(path: string, method: string, body: unknown) {
  return companySettingsRouter.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    validatingEnv,
  );
}

describe("会社設定の書き込み系の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("PUT / の応答は successMessageResponseSchema に合う", async () => {
    const res = await jsonRequest("/", "PUT", { is_pagination_enabled: true });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /test-email の応答は successMessageResponseSchema に合う", async () => {
    const res = await jsonRequest("/test-email", "POST", {
      toEmail: "test@example.com",
      settings: { company_name: "テスト会社", smtp_host: "smtp.example.com", smtp_port: 587 },
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
