// ログの保存期間(audit_log_retention_days・mail_log_retention_days・otp_log_retention_days)の入力チェック・保存・取得を確かめる
import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { companySettingsRouter } from "./index";

beforeEach(async () => {
  await env.COMPANY_SETTINGS.delete("config");
});

function put(body: unknown) {
  return companySettingsRouter.request(
    "/",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    env,
  );
}

async function getRetention() {
  const res = await companySettingsRouter.request("/", {}, env);
  expect(res.status).toBe(200);
  const body = await res.json();
  return body.audit_log_retention_days;
}

describe("監査ログの保存期間(audit_log_retention_days)", () => {
  it("未設定の時は null(無期限)を返す", async () => {
    expect(await getRetention()).toBeNull();
  });

  it("1〜3650 の整数を保存し、GET で同じ値を返す", async () => {
    expect((await put({ audit_log_retention_days: 1 })).status).toBe(200);
    expect(await getRetention()).toBe(1);

    expect((await put({ audit_log_retention_days: 3650 })).status).toBe(200);
    expect(await getRetention()).toBe(3650);
  });

  it("文字列の数字(画面の入力)も数値として保存する", async () => {
    expect((await put({ audit_log_retention_days: "90" })).status).toBe(200);
    expect(await getRetention()).toBe(90);
  });

  it("null と空文字は無期限(null)として保存する", async () => {
    await put({ audit_log_retention_days: 30 });
    expect((await put({ audit_log_retention_days: null })).status).toBe(200);
    expect(await getRetention()).toBeNull();

    await put({ audit_log_retention_days: 30 });
    expect((await put({ audit_log_retention_days: "" })).status).toBe(200);
    expect(await getRetention()).toBeNull();
  });

  it.each([
    ["0", 0],
    ["3651", 3651],
    ["-1", -1],
    ["1.5", 1.5],
    ["abc", "abc"],
  ])("範囲外・整数でない値 %s は 400 で保存しない", async (_label, value) => {
    const res = await put({ audit_log_retention_days: value });
    expect(res.status).toBe(400);
    expect(await getRetention()).toBeNull();
  });

  it("メールログ・OTP の記録の保存期間は、未設定 null・空欄で無期限、1〜3650 の整数を保存できる", async () => {
    const getKey = async (key: string) => {
      const res = await companySettingsRouter.request("/", {}, env);
      return ((await res.json()) as Record<string, unknown>)[key];
    };
    expect(await getKey("mail_log_retention_days")).toBeNull();
    expect(await getKey("otp_log_retention_days")).toBeNull();

    expect((await put({ mail_log_retention_days: "365", otp_log_retention_days: 30 })).status).toBe(200);
    expect(await getKey("mail_log_retention_days")).toBe(365);
    expect(await getKey("otp_log_retention_days")).toBe(30);

    expect((await put({ mail_log_retention_days: "", otp_log_retention_days: null })).status).toBe(200);
    expect(await getKey("mail_log_retention_days")).toBeNull();
    expect(await getKey("otp_log_retention_days")).toBeNull();
  });

  it.each([
    ["mail_log_retention_days", 0],
    ["mail_log_retention_days", 3651],
    ["mail_log_retention_days", "1.5"],
    ["otp_log_retention_days", -1],
    ["otp_log_retention_days", "abc"],
  ])("%s に範囲外・整数でない値 %s を入れると 400 で、どの保存期間も保存しない", async (key, value) => {
    await put({ audit_log_retention_days: 10 });
    const res = await put({ [key]: value });
    expect(res.status).toBe(400);
    expect(await getRetention()).toBe(10);
  });
});
