import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { SwrTestWrapper } from "../data/swr-test-wrapper";
import { useDocumentPicker, buildDocumentPickerUrl } from "./use-document-picker";

// BUG-162: 伝票を一覧から選ぶ画面の読み取り(useDocumentPicker)のテスト
// page・limit・sortBy・sortOrder は必ず付ける。検索語を変えると1ページ目に戻る。応答は {data, pagination}。

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function pagedBody(items: unknown[], total = items.length, totalPages = total ? Math.ceil(total / 20) : 0) {
  return { data: items, pagination: { page: 1, limit: 20, total, totalPages } };
}

function listCalls(spy: ReturnType<typeof vi.fn>) {
  return spy.mock.calls
    .map(([u]) => new URL(String(u), "http://localhost").searchParams)
    .filter((params) => params.has("page"));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildDocumentPickerUrl", () => {
  it("page・limit・並び順を必ず付け、検索語がある時だけ keyword を付ける", () => {
    const url = buildDocumentPickerUrl("/api/sales-orders?status=APPROVED", { page: 2, keyword: "", sortBy: "orderDate" });
    const params = new URL(url, "http://localhost").searchParams;
    expect(url.startsWith("/api/sales-orders?status=APPROVED&")).toBe(true);
    expect(params.get("page")).toBe("2");
    expect(params.get("limit")).toBe("20");
    expect(params.get("sortBy")).toBe("orderDate,id");
    expect(params.get("sortOrder")).toBe("desc,desc");
    expect(params.has("keyword")).toBe(false);

    const withKeyword = buildDocumentPickerUrl("/api/quotes", { page: 1, keyword: "SO-1", sortBy: "quoteDate" });
    expect(new URL(withKeyword, "http://localhost").searchParams.get("keyword")).toBe("SO-1");
  });
});

describe("useDocumentPicker", () => {
  it("最初の読み込みで、ページ・件数・並び順を必ず付けて1回だけ問い合わせる", async () => {
    const spy = vi.fn(async () => jsonResponse(pagedBody([{ id: "SO-1" }], 1)));
    vi.stubGlobal("fetch", spy);

    const { result } = renderHook(() => useDocumentPicker<{ id: string }>({ listUrl: "/api/sales-orders", sortBy: "orderDate" }), {
      wrapper: SwrTestWrapper,
    });

    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.total).toBe(1);
    const calls = listCalls(spy);
    expect(calls).toHaveLength(1);
    expect(calls[0].get("page")).toBe("1");
    expect(calls[0].get("limit")).toBe("20");
    expect(calls[0].get("sortBy")).toBe("orderDate,id");
    expect(calls[0].get("sortOrder")).toBe("desc,desc");
  });

  it("次のページを選ぶと、そのページを読む", async () => {
    const spy = vi.fn(async () => jsonResponse(pagedBody([{ id: "SO-1" }], 45)));
    vi.stubGlobal("fetch", spy);

    const { result } = renderHook(() => useDocumentPicker<{ id: string }>({ listUrl: "/api/sales-orders", sortBy: "orderDate" }), {
      wrapper: SwrTestWrapper,
    });
    await waitFor(() => expect(result.current.totalPages).toBe(3));

    act(() => result.current.setPage(2));
    await waitFor(() => expect(result.current.page).toBe(2));
    await waitFor(() => expect(listCalls(spy).some((p) => p.get("page") === "2")).toBe(true));
  });

  it("検索語を入力すると、少し待ってから keyword を付けて読み、1ページ目に戻す", async () => {
    const spy = vi.fn(async () => jsonResponse(pagedBody([], 0)));
    vi.stubGlobal("fetch", spy);

    const { result } = renderHook(() => useDocumentPicker<{ id: string }>({ listUrl: "/api/quotes", sortBy: "quoteDate" }), {
      wrapper: SwrTestWrapper,
    });
    await waitFor(() => expect(listCalls(spy).length).toBeGreaterThan(0));
    act(() => result.current.setPage(3));
    await waitFor(() => expect(result.current.page).toBe(3));

    act(() => result.current.setKeyword("見積-01"));
    expect(result.current.keyword).toBe("見積-01");
    await waitFor(() => expect(listCalls(spy).some((p) => p.get("keyword") === "見積-01")).toBe(true));
    const withKeyword = listCalls(spy).filter((p) => p.get("keyword") === "見積-01");
    expect(withKeyword.every((p) => p.get("page") === "1")).toBe(true);
    expect(result.current.page).toBe(1);
  });

  it("0件の時は件数 0 と空の一覧を返す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(pagedBody([], 0))));

    const { result } = renderHook(() => useDocumentPicker<{ id: string }>({ listUrl: "/api/quotes", sortBy: "quoteDate" }), {
      wrapper: SwrTestWrapper,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toEqual([]);
    expect(result.current.total).toBe(0);
    expect(result.current.totalPages).toBe(0);
    expect(result.current.error).toBe("");
  });

  it("読み込みに失敗すると error を返す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ message: "サーバーの障害" }, 500)));

    const { result } = renderHook(() => useDocumentPicker<{ id: string }>({ listUrl: "/api/quotes", sortBy: "quoteDate" }), {
      wrapper: SwrTestWrapper,
    });
    await waitFor(() => expect(result.current.error).not.toBe(""));
    expect(result.current.loading).toBe(false);
  });

  it("listUrl が null の間は読まない", async () => {
    const spy = vi.fn(async () => jsonResponse(pagedBody([{ id: "X" }], 1)));
    vi.stubGlobal("fetch", spy);

    const { result } = renderHook(() => useDocumentPicker<{ id: string }>({ listUrl: null, sortBy: "orderDate" }), {
      wrapper: SwrTestWrapper,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(spy).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
  });
});
