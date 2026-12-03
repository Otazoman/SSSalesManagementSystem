import { describe, it, expect } from "vitest";
import {
  buildDocumentOtpMailBody,
  redactSentBody,
  REDACTED_OTP_CODE,
  REDACTED_RESET_TOKEN,
} from "./redact-sent-body";

const TOKEN = "3f2c9a4e-1b7d-4c8e-9f00-aabbccddeeff";
const resetBody = [
  "山田 太郎 様",
  "",
  "パスワードの再設定要求を受け付けました。",
  "",
  "■ パスワード再設定URL:",
  `https://example.test/password-reset?token=${TOKEN}`,
  "",
  "※ 本メールに覚えがない場合は、お手数ですがメールを破棄してください。",
].join("\n");

describe("redactSentBody: パスワード再設定(password_reset)", () => {
  it("URL の token だけを置き換え、ほかの本文はそのまま残す", () => {
    const redacted = redactSentBody("password_reset", resetBody);
    expect(redacted).not.toContain(TOKEN);
    expect(redacted).toBe(
      resetBody.replace(`password-reset?token=${TOKEN}`, `password-reset?token=${REDACTED_RESET_TOKEN}`),
    );
  });

  it("Slack の本文(同じURL)も置き換える", () => {
    const redacted = redactSentBody("password_reset", `hi\nhttps://x.test/password-reset?token=${TOKEN}`);
    expect(redacted).toBe(`hi\nhttps://x.test/password-reset?token=${REDACTED_RESET_TOKEN}`);
  });
});

describe("redactSentBody: 帳票の確認コード(*_download_otp)", () => {
  const otpBody = buildDocumentOtpMailBody({ label: "見積書", otpCode: "4821", expiryMinutes: 10 });

  it("コードの行だけを置き換え、有効期限と注意書きは残す", () => {
    const redacted = redactSentBody("quote_download_otp", otpBody);
    expect(redacted).toBe(
      [
        "見積書ダウンロードの確認コードは以下の通りです。",
        "",
        REDACTED_OTP_CODE,
        "",
        "このコードは発行から10分間有効です。",
        "心当たりのない場合は、このメールを破棄してください。",
      ].join("\n"),
    );
    expect(redacted).not.toContain("4821");
  });

  it("直接登録される3件(入荷指示書・出荷指示書・納品書)も同じ並びで置き換える", () => {
    for (const category of [
      "receipt_instruction_download_otp",
      "shipment_instruction_download_otp",
      "delivery_note_download_otp",
    ]) {
      const body = ["入荷指示書ダウンロードの確認コードは以下の通りです。", "", "0042", "", "このコードは発行から10分間有効です。"].join("\n");
      expect(redactSentBody(category, body)).not.toContain("0042");
    }
  });

  it("並びが想定と違う時は、本文全体を消す(漏らさない側に倒す)", () => {
    expect(redactSentBody("quote_download_otp", "変な本文\n1234")).toBe(REDACTED_OTP_CODE);
  });
});

describe("redactSentBody: 対象外の category", () => {
  it("他の category の本文は変えない(URL や数字があっても)", () => {
    const body = `password-reset?token=${TOKEN}\n\n1234`;
    expect(redactSentBody("sales_quote", body)).toBe(body);
    expect(redactSentBody("login_otp", "1234")).toBe("1234");
    expect(redactSentBody("workflow_request", resetBody)).toBe(resetBody);
  });

  it("本文が null なら null のまま", () => {
    expect(redactSentBody("password_reset", null)).toBeNull();
  });
});
