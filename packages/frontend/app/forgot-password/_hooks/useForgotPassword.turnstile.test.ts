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

import { useForgotPassword } from "./useForgotPassword";

const event = { preventDefault: () => {} } as React.SyntheticEvent;

beforeEach(() => {
  mockTurnstile.reset.mockReset();
  mockTurnstile.headers = { "cf-turnstile-response": "tok-forgot" };
});
afterEach(() => vi.unstubAllGlobals());

describe("useForgotPassword: Turnstile の token", () => {
  it("再設定の依頼に token をヘッダーで付ける", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ success: true, message: "ok" }), { headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useForgotPassword());
    act(() => result.current.setEmail("a@example.com"));
    await act(async () => {
      await result.current.handleRequestReset(event);
    });

    const [, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get("cf-turnstile-response")).toBe("tok-forgot");
    expect(mockTurnstile.reset).toHaveBeenCalled();
  });
});
