import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useProductScanLookup } from "./use-product-scan-lookup";
import type { ProductListRow } from "../../_shared/types/master-rows";

// PERF-13: 読み取りの照合。読んだ順に1件ずつ照合し、照合の途中の同じコードは捨てる
function product(id: string): ProductListRow {
  return { id, name: `品目${id}`, status: "active" } as unknown as ProductListRow;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** by-scan-code の応答を、呼び出しごとに手で返せるようにする */
function deferredScanFetch() {
  const pending = new Map<string, (res: Response) => void>();
  const fetchMock = vi.fn(
    (input: RequestInfo | URL) =>
      new Promise<Response>((resolve) => {
        const code = new URL(String(input), "http://localhost").searchParams.get("code") ?? "";
        pending.set(code, resolve);
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, pending };
}

function scanCodesRequested(fetchMock: { mock: { calls: unknown[][] } }) {
  return fetchMock.mock.calls.map((c) => new URL(String(c[0]), "http://localhost").searchParams.get("code"));
}

describe("useProductScanLookup", () => {
  it("読んだコードで by-scan-code を1回呼び、見つかった品目を渡す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ product: product("ITEM-1") })),
    );
    const onResult = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(() => useProductScanLookup());

    result.current(" 4901234567890 ", onResult, onError);
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(product("ITEM-1")));
    expect(fetch).toHaveBeenCalledWith("/api/products/by-scan-code?code=4901234567890", expect.anything());
    expect(onError).not.toHaveBeenCalled();
  });

  it("二つ続けて読んだら、前の照合が終わってから次を照合し、読んだ順に結果を渡す", async () => {
    const { fetchMock, pending } = deferredScanFetch();
    const results: Array<ProductListRow | null> = [];
    const { result } = renderHook(() => useProductScanLookup());

    result.current("CODE-A", (p) => results.push(p), vi.fn());
    result.current("CODE-B", (p) => results.push(p), vi.fn());
    await waitFor(() => expect(scanCodesRequested(fetchMock)).toEqual(["CODE-A"]));

    pending.get("CODE-A")!(jsonResponse({ product: product("ITEM-A") }));
    await waitFor(() => expect(scanCodesRequested(fetchMock)).toEqual(["CODE-A", "CODE-B"]));
    pending.get("CODE-B")!(jsonResponse({ product: null }));
    await waitFor(() => expect(results).toEqual([product("ITEM-A"), null]));
  });

  it("照合の途中に同じコードをもう一度読んでも、二重に照合しない", async () => {
    const { fetchMock, pending } = deferredScanFetch();
    const onResult = vi.fn();
    const { result } = renderHook(() => useProductScanLookup());

    result.current("CODE-A", onResult, vi.fn());
    result.current("CODE-A", onResult, vi.fn());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    pending.get("CODE-A")!(jsonResponse({ product: product("ITEM-A") }));
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    // 照合が終わった後に同じコードを読めば、もう一度照合する
    result.current("CODE-A", onResult, vi.fn());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("照合が失敗したら、その内容を onError に渡し、次の読み取りは続けて照合する", async () => {
    const { fetchMock, pending } = deferredScanFetch();
    const onResult = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(() => useProductScanLookup());

    result.current("CODE-A", onResult, onError);
    result.current("CODE-B", onResult, onError);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    pending.get("CODE-A")!(jsonResponse({ message: "一時的に失敗しました" }, 500));
    await waitFor(() => expect(onError).toHaveBeenCalledWith("一時的に失敗しました"));
    expect(onResult).not.toHaveBeenCalled();

    await waitFor(() => expect(scanCodesRequested(fetchMock)).toEqual(["CODE-A", "CODE-B"]));
    pending.get("CODE-B")!(jsonResponse({ product: product("ITEM-B") }));
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(product("ITEM-B")));
  });

  it("空白だけのコードは照合しない", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useProductScanLookup());
    result.current("   ", vi.fn(), vi.fn());
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
