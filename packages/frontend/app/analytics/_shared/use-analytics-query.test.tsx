import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { useAnalyticsQuery } from "./use-analytics-query";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useAnalyticsQuery", () => {
  it("条件をクリアした後の再検索では、読み込み中に前の結果を出さない", async () => {
    // A は即座に返し、B は手動で返す(読み込み中の状態を確かめるため)
    let resolveB!: (res: Response) => void;
    const pendingB = new Promise<Response>((resolve) => {
      resolveB = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url === "/api/a?x=1" ? jsonResponse({ v: "A" }) : pendingB)),
    );
    const { result } = renderHook(() => useAnalyticsQuery<{ v: string }>("集計に失敗しました"), {
      wrapper: SwrTestWrapper,
    });

    act(() => result.current.run("/api/a?x=1"));
    await waitFor(() => expect(result.current.result).toEqual({ v: "A" }));

    act(() => result.current.reset());
    expect(result.current.result).toBeNull();

    act(() => result.current.run("/api/b?x=2"));
    expect(result.current.loading).toBe(true);
    expect(result.current.result).toBeNull();

    await act(async () => {
      resolveB(jsonResponse({ v: "B" }));
    });
    await waitFor(() => expect(result.current.result).toEqual({ v: "B" }));
    expect(result.current.loading).toBe(false);
  });

  it("条件を変えて再検索する時は、新しい結果が届くまで前の結果を表示し続ける", async () => {
    let resolveB!: (res: Response) => void;
    const pendingB = new Promise<Response>((resolve) => {
      resolveB = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url === "/api/a?x=1" ? jsonResponse({ v: "A" }) : pendingB)),
    );
    const { result } = renderHook(() => useAnalyticsQuery<{ v: string }>("集計に失敗しました"), {
      wrapper: SwrTestWrapper,
    });

    act(() => result.current.run("/api/a?x=1"));
    await waitFor(() => expect(result.current.result).toEqual({ v: "A" }));

    act(() => result.current.run("/api/b?x=2"));
    expect(result.current.loading).toBe(true);
    expect(result.current.result).toEqual({ v: "A" });

    await act(async () => {
      resolveB(jsonResponse({ v: "B" }));
    });
    await waitFor(() => expect(result.current.result).toEqual({ v: "B" }));
  });
});
