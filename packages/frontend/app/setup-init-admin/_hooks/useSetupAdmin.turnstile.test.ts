import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }));

const mockTurnstile = vi.hoisted(() => ({ headers: null as Record<string, string> | null, reset: vi.fn() }));
vi.mock("../../_shared/hooks/use-turnstile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../_shared/hooks/use-turnstile")>()),
  useTurnstile: () => ({
    enabled: true,
    containerRef: () => {},
    getHeaders: () => mockTurnstile.headers,
    reset: mockTurnstile.reset,
    scriptError: false,
  }),
}));

import { useSetupAdmin } from "./useSetupAdmin";

const event = { preventDefault: () => {} } as React.FormEvent<HTMLFormElement>;

beforeEach(() => {
  mockTurnstile.reset.mockReset();
  mockTurnstile.headers = { "cf-turnstile-response": "tok-setup" };
});
afterEach(() => vi.unstubAllGlobals());

describe("useSetupAdmin: Turnstile の token", () => {
  it("初期管理者の登録に token をヘッダーで付ける", async () => {
    const fetchSpy = vi.fn(async (url: string) =>
      url === "/api/users/count"
        ? new Response(JSON.stringify({ totalUsers: 0 }), { headers: { "Content-Type": "application/json" } })
        : new Response(JSON.stringify({ success: true }), { headers: { "Content-Type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useSetupAdmin());
    act(() => {
      result.current.setPassword("secret1");
      result.current.setConfirmPassword("secret1");
    });
    await act(async () => {
      await result.current.handleSubmit(event);
    });

    const call = fetchSpy.mock.calls.find(([u]) => u === "/api/users/setup-admin") as unknown as [string, RequestInit];
    expect(new Headers(call[1].headers).get("cf-turnstile-response")).toBe("tok-setup");
    expect(mockTurnstile.reset).toHaveBeenCalled();
  });
});
