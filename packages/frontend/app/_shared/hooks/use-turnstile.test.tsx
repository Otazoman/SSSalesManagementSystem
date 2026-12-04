// Turnstile の画面側の hook。サイトキーが無い時は何もせず、ある時は描画・token・reset を行う
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const RENDER_SPY = vi.fn<(element: HTMLElement, options: unknown) => string>(() => "widget-1");
const RESET_SPY = vi.fn();

describe("useTurnstile(サイトキーあり)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key-test");
    RENDER_SPY.mockClear();
    RESET_SPY.mockClear();
    (window as unknown as { turnstile?: unknown }).turnstile = { render: RENDER_SPY, reset: RESET_SPY };
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    delete (window as unknown as { turnstile?: unknown }).turnstile;
  });

  it("確認が済むまで getHeaders は null、済んだら cf-turnstile-response を返し、reset で捨てる", async () => {
    const { useTurnstile } = await import("./use-turnstile");
    const { result } = renderHook(() => useTurnstile());
    expect(result.current.enabled).toBe(true);
    expect(result.current.getHeaders()).toBeNull();

    const el = document.createElement("div");
    document.body.appendChild(el);
    await act(async () => {
      result.current.containerRef(el);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(RENDER_SPY).toHaveBeenCalledWith(el, expect.objectContaining({ sitekey: "site-key-test" }));

    const options = RENDER_SPY.mock.calls[0][1] as unknown as { callback: (t: string) => void };
    act(() => options.callback("token-abc"));
    expect(result.current.getHeaders()).toEqual({ "cf-turnstile-response": "token-abc" });

    act(() => result.current.reset());
    expect(RESET_SPY).toHaveBeenCalledWith("widget-1");
    expect(result.current.getHeaders()).toBeNull();
    el.remove();
  });
});

describe("useTurnstile(サイトキーなし)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("無効の時はヘッダーを付けず(空)、描画もしない", async () => {
    const { useTurnstile } = await import("./use-turnstile");
    const { result } = renderHook(() => useTurnstile());
    expect(result.current.enabled).toBe(false);
    expect(result.current.getHeaders()).toEqual({});
  });
});
