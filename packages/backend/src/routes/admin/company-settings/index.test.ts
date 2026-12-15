import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { companySettingsRouter } from "./index";
import { isQuoteWorkflowGloballyEnabled } from "../../../workflow-engine/settings";

/**
 * ページネーション有効/無効フラグ(is_pagination_enabled)は PERF-12 で廃止した。その扱い(返さない・保存しない)を確かめる最小限のテスト。
 * company-settings機能自体の既存テストは元々存在しないため、新規追加分のみを対象とする。
 */

beforeEach(async () => {
  await env.COMPANY_SETTINGS.delete("config");
});

describe("GET /", () => {
  // PERF-12: 一覧のページネーションは常時ON。is_pagination_enabled(会社設定)は廃止したため返さない
  it("KV未設定時、is_pagination_enabledは返さない(設定項目として存在しない)", async () => {
    const res = await companySettingsRouter.request("/", {}, env);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect("is_pagination_enabled" in body).toBe(false);
  });

  it("廃止前に保存されたKVの is_pagination_enabled は、GETで取り除いて返す", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ company_name: "旧", is_pagination_enabled: true }));
    const body = await (await companySettingsRouter.request("/", {}, env)).json();
    expect(body.company_name).toBe("旧");
    expect("is_pagination_enabled" in body).toBe(false);
  });
});

describe("PUT /", () => {
  // PERF-12: 旧クライアントが is_pagination_enabled を送ってきても、入力スキーマは未知の項目を無視するため400にならず、保存もしない
  it("旧クライアントが is_pagination_enabled を送っても保存は成功し、GETには返さない", async () => {
    const putRes = await companySettingsRouter.request(
      "/",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_pagination_enabled: true }),
      },
      env,
    );
    expect(putRes.status).toBe(200);

    const getRes = await companySettingsRouter.request("/", {}, env);
    const body = await getRes.json();
    expect("is_pagination_enabled" in body).toBe(false);
    const stored = JSON.parse((await env.COMPANY_SETTINGS.get("config")) ?? "{}");
    expect("is_pagination_enabled" in stored).toBe(false);
  });

  it("document_number_formatsを保存すると、以後のGETに種別ごとの設定が反映される", async () => {
    const putRes = await companySettingsRouter.request(
      "/",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          document_number_formats: {
            sales_order: { usePrefix: true, prefix: "JYU", digitCount: 6 },
            audit: { usePrefix: false, prefix: "", digitCount: 3 },
          },
        }),
      },
      env,
    );
    expect(putRes.status).toBe(200);

    const getRes = await companySettingsRouter.request("/", {}, env);
    const body = await getRes.json();
    expect(body.document_number_formats.sales_order).toEqual({
      usePrefix: true,
      prefix: "JYU",
      digitCount: 6,
    });
    expect(body.document_number_formats.audit).toEqual({
      usePrefix: false,
      prefix: "",
      digitCount: 3,
    });
  });

  it("master_code_formatsを保存すると、以後のGETに種別ごとの設定が反映される", async () => {
    const putRes = await companySettingsRouter.request(
      "/",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          master_code_formats: {
            partners: { usePrefix: true, prefix: "TORI", digitCount: 5 },
            warehouses: { usePrefix: false, prefix: "", digitCount: 3 },
          },
        }),
      },
      env,
    );
    expect(putRes.status).toBe(200);

    const getRes = await companySettingsRouter.request("/", {}, env);
    const body = await getRes.json();
    expect(body.master_code_formats.partners).toEqual({
      usePrefix: true,
      prefix: "TORI",
      digitCount: 5,
    });
    expect(body.master_code_formats.warehouses).toEqual({
      usePrefix: false,
      prefix: "",
      digitCount: 3,
    });
  });
});

// BUG-011: SMTP のパスワード・Slack の Bot トークンを、取得 API で返さない
describe("秘密の値(smtp_pass・slack_bot_token)", () => {
  async function put(body: Record<string, unknown>) {
    const res = await companySettingsRouter.request(
      "/",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      env,
    );
    expect(res.status).toBe(200);
  }

  async function stored() {
    return JSON.parse((await env.COMPANY_SETTINGS.get("config")) ?? "{}");
  }

  it("取得 API は値を空で返し、設定済みかどうかだけを返す", async () => {
    await put({ smtp_pass: "pass-1", slack_bot_token: "xoxb-1" });

    const res = await companySettingsRouter.request("/", {}, env);
    const body = await res.json();
    expect(body.smtp_pass).toBe("");
    expect(body.slack_bot_token).toBe("");
    expect(body.smtp_pass_configured).toBe(true);
    expect(body.slack_bot_token_configured).toBe(true);
    expect(JSON.stringify(body)).not.toContain("pass-1");
    expect(JSON.stringify(body)).not.toContain("xoxb-1");
  });

  it("未設定なら configured は false", async () => {
    const res = await companySettingsRouter.request("/", {}, env);
    const body = await res.json();
    expect(body.smtp_pass_configured).toBe(false);
    expect(body.slack_bot_token_configured).toBe(false);
  });

  it("空欄のまま保存すると今の値を残し、入力して保存すると置き換える", async () => {
    await put({ smtp_pass: "pass-1", slack_bot_token: "xoxb-1" });

    await put({ smtp_pass: "", slack_bot_token: "" });
    expect((await stored()).smtp_pass).toBe("pass-1");
    expect((await stored()).slack_bot_token).toBe("xoxb-1");

    await put({ smtp_pass: "pass-2", slack_bot_token: "xoxb-2" });
    expect((await stored()).smtp_pass).toBe("pass-2");
    expect((await stored()).slack_bot_token).toBe("xoxb-2");
  });
});

describe("BUG-052: 承認機能の項目を送らずに保存した時", () => {
  it("承認機能はOFFとして保存され、GETもOFFを返し、実際の判定もOFF", async () => {
    const putRes = await companySettingsRouter.request(
      "/",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
      env,
    );
    expect(putRes.status).toBe(200);

    const body = await (await companySettingsRouter.request("/", {}, env)).json();
    expect(body.is_quote_approval_enabled).toBe(false);
    expect(body.is_partner_approval_enabled).toBe(false);
    expect(await isQuoteWorkflowGloballyEnabled(env.COMPANY_SETTINGS)).toBe(false);
  });
});

describe("REQ-031: 全員にログイン時の OTP を必須にする", () => {
  const put = (body: Record<string, unknown>) =>
    companySettingsRouter.request(
      "/",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      env,
    );

  it("メール送信(SMTP のユーザー名・パスワード)が未設定なら ON にできない(400で、保存しない)", async () => {
    const res = await put({ login_otp_required: true });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("メール送信(SMTPのユーザー名・パスワード)の設定が必要です");
    expect(await env.COMPANY_SETTINGS.get("config")).toBeNull();
  });

  it("SMTP が設定済みなら ON で保存でき、GET にも返る。既定は OFF", async () => {
    expect(((await (await companySettingsRouter.request("/", {}, env)).json()) as any).login_otp_required).toBe(false);
    const res = await put({ login_otp_required: true, smtp_user: "user@example.com", smtp_pass: "pass-1" });
    expect(res.status).toBe(200);
    expect(((await (await companySettingsRouter.request("/", {}, env)).json()) as any).login_otp_required).toBe(true);
    // 保存済みのパスワードは画面に返さないため、空欄のまま保存しても ON のままにできる
    expect((await put({ login_otp_required: true, smtp_user: "user@example.com", smtp_pass: "" })).status).toBe(200);
  });
});

describe("年度の開始月(fiscal_year_start_month)", () => {
  const put = (body: unknown) =>
    companySettingsRouter.request(
      "/",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      env,
    );
  const getSetting = async () => ((await (await companySettingsRouter.request("/", {}, env)).json()) as any).fiscal_year_start_month;

  it("未設定の時は4月(\"4\")を返す", async () => {
    expect(await getSetting()).toBe("4");
  });

  it("1〜12の数字で保存でき、以後のGETに文字列で返る", async () => {
    expect((await put({ fiscal_year_start_month: 1 })).status).toBe(200);
    expect(await getSetting()).toBe("1");
    expect((await put({ fiscal_year_start_month: "12" })).status).toBe(200);
    expect(await getSetting()).toBe("12");
  });

  it("1〜12以外、または数字以外は400で、保存しない", async () => {
    expect((await put({ fiscal_year_start_month: "0" })).status).toBe(400);
    expect((await put({ fiscal_year_start_month: "13" })).status).toBe(400);
    expect((await put({ fiscal_year_start_month: "april" })).status).toBe(400);
    expect(await env.COMPANY_SETTINGS.get("config")).toBeNull();
  });
});
