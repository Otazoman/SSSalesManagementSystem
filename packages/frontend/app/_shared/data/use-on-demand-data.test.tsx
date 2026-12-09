import { describe, it, expect, vi, afterEach } from "vitest";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "./swr-test-wrapper";
import { useOnDemandData } from "./use-on-demand-data";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// 読み込みの応答を少し遅らせる(読み込み中の状態を確かめるため)
function slowJson(body: unknown) {
  return vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return jsonResponse(body);
  });
}

// 画面の部品に見立てた読み手。open が false の間は消えている(モーダルを閉じて作り直す状態)
function Consumer({ reuse }: { reuse: boolean }) {
  const { data, loading } = useOnDemandData<{ v: string }>("/api/a", { reuseCache: reuse });
  return <p>{loading ? "読み込み中" : (data?.v ?? "なし")}</p>;
}

function Host({ open, reuse = false }: { open: boolean; reuse?: boolean }) {
  return open ? <Consumer reuse={reuse} /> : null;
}

describe("useOnDemandData", () => {
  it("key が null の間は読まず、読み込み中でもない", () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ v: "A" }));
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useOnDemandData<{ v: string }>(null), { wrapper: SwrTestWrapper });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("key を指定すると読み、読み終わるまで loading が true になる", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ v: "A" }));
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useOnDemandData<{ v: string }>("/api/a"), { wrapper: SwrTestWrapper });

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.data).toEqual({ v: "A" }));
    expect(result.current.loading).toBe(false);
    expect(fetchSpy).toHaveBeenCalledWith("/api/a", expect.anything());
  });

  it("失敗した時は error を返し、onError を呼ぶ", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ message: "失敗" }, 500)));
    const onError = vi.fn();
    const { result } = renderHook(() => useOnDemandData<{ v: string }>("/api/a", { onError }), {
      wrapper: SwrTestWrapper,
    });

    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect((result.current.error as Error).message).toBe("失敗");
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(false);
    expect(onError).toHaveBeenCalled();
  });

  it("fetcher を指定すると、その関数で読む", async () => {
    const fetcher = vi.fn(async (key: string) => ({ key }));
    const { result } = renderHook(() => useOnDemandData<{ key: string }>("k1", { fetcher }), {
      wrapper: SwrTestWrapper,
    });

    await waitFor(() => expect(result.current.data).toEqual({ key: "k1" }));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("閉じて(key が null)開き直すと、前の値を読み込み済みとして出さず、読み直す", async () => {
    const fetchSpy = slowJson({ v: "A" });
    vi.stubGlobal("fetch", fetchSpy);
    const { result, rerender } = renderHook(({ k }: { k: string | null }) => useOnDemandData<{ v: string }>(k), {
      wrapper: SwrTestWrapper,
      initialProps: { k: "/api/a" as string | null },
    });
    await waitFor(() => expect(result.current.data).toEqual({ v: "A" }));
    expect(result.current.loading).toBe(false);

    rerender({ k: null });
    rerender({ k: "/api/a" });

    // 開き直した最初の描画から読み込み中。キャッシュの値が残っていても、応答が来るまで読み込み済みにしない
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual({ v: "A" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("画面の部品を作り直して開くと、キャッシュがあっても読み込み中から始まり、読み直す", async () => {
    const fetchSpy = slowJson({ v: "A" });
    vi.stubGlobal("fetch", fetchSpy);
    const { rerender } = render(<Host open />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(screen.getByText("A")).toBeInTheDocument());

    rerender(<Host open={false} />);
    rerender(<Host open />);

    expect(screen.getByText("読み込み中")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("A")).toBeInTheDocument());
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("reuseCache: 同じ部品の中で一度読んだ key は、閉じて開いても読まない", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ v: "A" }));
    vi.stubGlobal("fetch", fetchSpy);
    const { result, rerender } = renderHook(
      ({ k }: { k: string | null }) => useOnDemandData<{ v: string }>(k, { reuseCache: true }),
      { wrapper: SwrTestWrapper, initialProps: { k: "/api/a" as string | null } },
    );
    await waitFor(() => expect(result.current.data).toEqual({ v: "A" }));

    rerender({ k: null });
    rerender({ k: "/api/a" });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result.current.data).toEqual({ v: "A" });
    expect(result.current.loading).toBe(false);
  });

  it("reuseCache: 画面の部品を作り直すと、キャッシュがあっても読み直す", async () => {
    const fetchSpy = slowJson({ v: "A" });
    vi.stubGlobal("fetch", fetchSpy);
    const { rerender } = render(<Host open reuse />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(screen.getByText("A")).toBeInTheDocument());

    rerender(<Host open={false} reuse />);
    rerender(<Host open reuse />);

    expect(screen.getByText("読み込み中")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("A")).toBeInTheDocument());
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
