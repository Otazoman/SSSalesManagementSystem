import { describe, it, expect, vi, afterEach } from "vitest";
import { isTurnstileProtectedRequest, verifyTurnstileToken } from "./turnstile";

afterEach(() => {
  vi.restoreAllMocks();
});

const URL_ = new URL("https://frontend.example.com/api/auth/login");
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

describe("verifyTurnstileToken", () => {
  it("success が true で hostname が一致すれば ok", async () => {
    const fetchImpl = vi.fn(async () => json({ success: true, hostname: "frontend.example.com" }));
    const result = await verifyTurnstileToken({ token: "t", secret: "s", requestUrl: URL_, remoteIp: "1.2.3.4", fetchImpl });
    expect(result).toEqual({ ok: true });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URLSearchParams(init.body as string).get("remoteip")).toBe("1.2.3.4");
  });

  it("token が無ければ Siteverify を呼ばずに missing-token", async () => {
    const fetchImpl = vi.fn(async () => json({ success: true }));
    expect(await verifyTurnstileToken({ token: null, secret: "s", requestUrl: URL_, remoteIp: null, fetchImpl })).toEqual({
      ok: false,
      reason: "missing-token",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("success が false なら rejected", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => json({ success: false, "error-codes": ["timeout-or-duplicate"] }));
    expect(await verifyTurnstileToken({ token: "t", secret: "s", requestUrl: URL_, remoteIp: null, fetchImpl })).toEqual({
      ok: false,
      reason: "rejected",
    });
  });

  it("hostname が別なら rejected", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => json({ success: true, hostname: "evil.example.com" }));
    expect(await verifyTurnstileToken({ token: "t", secret: "s", requestUrl: URL_, remoteIp: null, fetchImpl })).toEqual({
      ok: false,
      reason: "rejected",
    });
  });

  it("テスト用の秘密の値なら、ホスト名が example.com でも ok", async () => {
    const fetchImpl = vi.fn(async () => json({ success: true, hostname: "example.com" }));
    expect(
      await verifyTurnstileToken({ token: "t", secret: "1x0000000000000000000000000000000AA", requestUrl: URL_, remoteIp: null, fetchImpl }),
    ).toEqual({ ok: true });
  });

  it("本物らしい秘密の値なら、ホスト名が example.com だと localhost の画面でも rejected", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => json({ success: true, hostname: "example.com" }));
    const localUrl = new URL("http://localhost:8788/api/auth/login");
    expect(
      await verifyTurnstileToken({ token: "t", secret: "real-looking-secret", requestUrl: localUrl, remoteIp: null, fetchImpl }),
    ).toEqual({ ok: false, reason: "rejected" });
  });

  it("テスト用の秘密の値でも success が false なら rejected", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => json({ success: false, hostname: "example.com", "error-codes": ["invalid-input-response"] }));
    expect(
      await verifyTurnstileToken({ token: "t", secret: "2x0000000000000000000000000000000AA", requestUrl: URL_, remoteIp: null, fetchImpl }),
    ).toEqual({ ok: false, reason: "rejected" });
  });

  it("通信に失敗したら unavailable(安全側に倒す)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("offline");
    });
    expect(await verifyTurnstileToken({ token: "t", secret: "s", requestUrl: URL_, remoteIp: null, fetchImpl })).toEqual({
      ok: false,
      reason: "unavailable",
    });
  });
});

describe("isTurnstileProtectedRequest", () => {
  it("POST の login・forgot-password・setup-admin だけが対象", () => {
    expect(isTurnstileProtectedRequest("POST", "/api/auth/login")).toBe(true);
    expect(isTurnstileProtectedRequest("POST", "/api/users/forgot-password")).toBe(true);
    expect(isTurnstileProtectedRequest("POST", "/api/users/setup-admin")).toBe(true);
    expect(isTurnstileProtectedRequest("GET", "/api/auth/login")).toBe(false);
    expect(isTurnstileProtectedRequest("POST", "/api/auth/login/otp/verify")).toBe(false);
  });
});
