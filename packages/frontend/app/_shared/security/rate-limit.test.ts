import { describe, it, expect, vi, afterEach } from "vitest";
import {
  checkRateLimit,
  clientIpFor,
  rateLimitRuleFor,
  resetRateLimitWarningForTest,
} from "./rate-limit";
import { TURNSTILE_PROTECTED_API_PATHS } from "./turnstile";

afterEach(() => {
  vi.restoreAllMocks();
  resetRateLimitWarningForTest();
});

const req = (headers: Record<string, string> = {}) => new Request("https://f.example.com/api/x", { method: "POST", headers });

describe("rateLimitRuleFor: 制限の種類", () => {
  it("ログイン・OTP・パスワード再設定などを、決められた binding に振り分ける", () => {
    expect(rateLimitRuleFor("/api/auth/login")).toEqual({ group: "login", binding: "RATE_LIMIT_AUTH" });
    expect(rateLimitRuleFor("/api/auth/login/otp/verify")).toEqual({ group: "otp-verify", binding: "RATE_LIMIT_AUTH" });
    expect(rateLimitRuleFor("/api/auth/login/otp/resend")).toEqual({ group: "otp-resend", binding: "RATE_LIMIT_SENSITIVE" });
    expect(rateLimitRuleFor("/api/users/forgot-password")).toEqual({ group: "forgot-password", binding: "RATE_LIMIT_SENSITIVE" });
    expect(rateLimitRuleFor("/api/users/setup-admin")).toEqual({ group: "setup-admin", binding: "RATE_LIMIT_SENSITIVE" });
  });

  it("取引先向けの OTP ダウンロード(依頼・確認)も対象にする", () => {
    expect(rateLimitRuleFor("/api/sales-billing/download-request/abc")?.binding).toBe("RATE_LIMIT_SENSITIVE");
    expect(rateLimitRuleFor("/api/sales-billing/download-verify/abc")?.binding).toBe("RATE_LIMIT_AUTH");
  });

  it("対象外のパスは制限しない", () => {
    expect(rateLimitRuleFor("/api/units")).toBeNull();
    expect(rateLimitRuleFor("/api/users/count")).toBeNull();
    expect(rateLimitRuleFor("/login")).toBeNull();
  });

  it("Turnstile の対象の API は、すべて制限の対象にもなっている", () => {
    for (const path of TURNSTILE_PROTECTED_API_PATHS) {
      expect(rateLimitRuleFor(path), path).not.toBeNull();
    }
  });
});

describe("checkRateLimit", () => {
  it("上限内なら null(転送を続ける)、上限を超えたら 429 と Retry-After を返す", async () => {
    const limit = vi.fn().mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false });
    const bindings = { RATE_LIMIT_AUTH: { limit } };

    expect(await checkRateLimit(req({ "CF-Connecting-IP": "1.2.3.4" }), "/api/auth/login", bindings)).toBeNull();
    const res = await checkRateLimit(req({ "CF-Connecting-IP": "1.2.3.4" }), "/api/auth/login", bindings);

    expect(res?.status).toBe(429);
    expect(res?.headers.get("Retry-After")).toBe("60");
    expect(limit).toHaveBeenNthCalledWith(2, { key: "login:1.2.3.4" });
  });

  it("キーは IP ごと・エンドポイントの種類ごとに分かれる", async () => {
    const limit = vi.fn(async () => ({ success: true }));
    await checkRateLimit(req({ "CF-Connecting-IP": "1.2.3.4" }), "/api/auth/login/otp/verify", { RATE_LIMIT_AUTH: { limit } });
    expect(limit).toHaveBeenCalledWith({ key: "otp-verify:1.2.3.4" });
  });

  it("binding が無い時は制限せず null を返す(ログは1回だけ)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await checkRateLimit(req(), "/api/auth/login", {})).toBeNull();
    expect(await checkRateLimit(req(), "/api/auth/login", {})).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("対象外のパスは binding があっても数えない", async () => {
    const limit = vi.fn(async () => ({ success: false }));
    expect(await checkRateLimit(req(), "/api/units", { RATE_LIMIT_AUTH: { limit } })).toBeNull();
    expect(limit).not.toHaveBeenCalled();
  });

  it("limit() が失敗したら通す(fail open)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const limit = vi.fn(async () => {
      throw new Error("boom");
    });
    expect(await checkRateLimit(req(), "/api/auth/login", { RATE_LIMIT_AUTH: { limit } })).toBeNull();
  });
});

describe("clientIpFor", () => {
  it("CF-Connecting-IP だけを見る(X-Forwarded-For は使わない)", () => {
    expect(clientIpFor(req({ "CF-Connecting-IP": " 1.2.3.4 " }))).toBe("1.2.3.4");
    expect(clientIpFor(req({ "X-Forwarded-For": "9.9.9.9" }))).toBe("unknown");
  });
});
