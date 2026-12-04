import { describe, it, expect, vi } from "vitest";
import { env } from "cloudflare:test";
import * as v from "valibot";
import { companySettingsRouter } from "./index";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { companySettingsClientResponseSchema } from "shared/admin/company-settings";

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

describe("会社設定の取得の応答が companySettingsClientResponseSchema に合う(検査フラグ on)", () => {
  it("GET / の応答は companySettingsClientResponseSchema に合う(既定値・保存後の両方)", async () => {
    const before = await companySettingsRouter.request("/", { method: "GET" }, validatingEnv);
    expect(before.status).toBe(200);
    expect(v.safeParse(companySettingsClientResponseSchema, await before.json()).success).toBe(true);

    const saved = await jsonRequest("/", "PUT", {
      audit_log_retention_days: 30,
      smtp_pass: "secret-pass",
      slack_bot_token: "xoxb-secret",
      document_number_formats: { sales_order: { usePrefix: true, prefix: "SO", digitCount: 5 } },
    });
    expect(saved.status).toBe(200);

    const after = await companySettingsRouter.request("/", { method: "GET" }, validatingEnv);
    const body = (await after.json()) as Record<string, unknown>;
    expect(v.safeParse(companySettingsClientResponseSchema, body).success).toBe(true);
    // 秘密の値は返さず、設定済みかどうかだけを返す
    expect(body.smtp_pass).toBe("");
    expect(body.slack_bot_token).toBe("");
    expect(body.smtp_pass_configured).toBe(true);
    expect(body.slack_bot_token_configured).toBe(true);
  });
});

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
