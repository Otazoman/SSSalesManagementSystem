// ログイン・パスワード再設定・初期管理者の登録の画面で、Turnstile の token がヘッダーで送られることの確認
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: () => {} }),
}));

const mockTurnstile = vi.hoisted(() => ({
  enabled: true,
  headers: null as Record<string, string> | null,
  reset: vi.fn(),
}));
vi.mock("../../_shared/hooks/use-turnstile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../_shared/hooks/use-turnstile")>()),
  useTurnstile: () => ({
    enabled: mockTurnstile.enabled,
    containerRef: () => {},
    getHeaders: () => mockTurnstile.headers,
    reset: mockTurnstile.reset,
    scriptError: false,
  }),
}));

import { useAuth } from "./useAuth";
import { TURNSTILE_NOT_READY_MESSAGE } from "../../_shared/hooks/use-turnstile";

const event = { preventDefault: () => {} } as React.SyntheticEvent;
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  push.mockReset();
  mockTurnstile.reset.mockReset();
  mockTurnstile.enabled = true;
  mockTurnstile.headers = { "cf-turnstile-response": "tok-login" };
});
afterEach(() => vi.unstubAllGlobals());

describe("useAuth: Turnstile の token", () => {
  it("パスワードの確認の送信には token をヘッダーで付け、送信の後に reset する", async () => {
    const fetchSpy = vi.fn(async (url: string) =>
      url === "/api/users/count" ? json({ totalUsers: 1 }) : json({ success: true, user: { id: "u", name: "u", role: "user" } }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useAuth());
    act(() => {
      result.current.setEmail("a@example.com");
      result.current.setPassword("pw");
    });
    await act(async () => {
      await result.current.handleSignIn(event);
    });

    const loginCall = fetchSpy.mock.calls.find(([u]) => u === "/api/auth/login") as unknown as [string, RequestInit];
    expect(new Headers(loginCall[1].headers).get("cf-turnstile-response")).toBe("tok-login");
    expect(mockTurnstile.reset).toHaveBeenCalled();
  });

  it("確認が済んでいなければ送信せず、案内を出す", async () => {
    mockTurnstile.headers = null;
    const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => json({ totalUsers: 1 }));
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useAuth());
    await act(async () => {
      await result.current.handleSignIn(event);
    });

    expect(fetchSpy.mock.calls.some(([u]) => u === "/api/auth/login")).toBe(false);
    expect(result.current.error).toBe(TURNSTILE_NOT_READY_MESSAGE);
  });
});
