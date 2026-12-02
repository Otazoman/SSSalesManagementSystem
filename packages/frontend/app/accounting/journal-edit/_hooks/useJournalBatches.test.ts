// TSK-019: useJournalBatches のテスト(検索条件の送信・ページング設定に応じたクエリ・並び替えの切替・ページ/件数変更)
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, act, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

const renderHook: typeof rtlRenderHook = (callback, options) => rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

const mockApiFetch = vi.fn();
vi.mock("../../../_shared/hooks/use-api-fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

const mockPagination = vi.fn();
vi.mock("../../../_shared/hooks/use-pagination-setting", () => ({
  usePaginationSetting: () => mockPagination(),
}));

async function importHook() {
  const mod = await import("./useJournalBatches");
  return mod.useJournalBatches;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("useJournalBatches(検索)", () => {
  it("空の条件と 'all' は送らず、ページング有効なら page と limit を付ける", async () => {
    mockPagination.mockReturnValue({ paginationEnabled: true });
    mockApiFetch.mockResolvedValue({
      data: [{ id: "B-1" }],
      pagination: { total: 1, totalPages: 1 },
    });
    const useJournalBatches = await importHook();

    const { result } = renderHook(() => useJournalBatches());
    await act(async () => {
      await result.current.syncBatches({ sourceType: "all", eventType: "", onlyOriginal: "true" });
    });

    const url = String(mockApiFetch.mock.calls[0][0]);
    expect(url).toContain("onlyOriginal=true");
    expect(url).not.toContain("sourceType");
    expect(url).not.toContain("eventType");
    expect(url).toContain("page=1");
    expect(url).toContain("limit=50");
    expect(result.current.batches).toEqual([{ id: "B-1" }]);
    expect(result.current.total).toBe(1);
  });

  it("ページング無効なら page / limit を付けず、配列の応答をそのまま一覧にする", async () => {
    mockPagination.mockReturnValue({ paginationEnabled: false });
    mockApiFetch.mockResolvedValue([{ id: "B-1" }, { id: "B-2" }]);
    const useJournalBatches = await importHook();

    const { result } = renderHook(() => useJournalBatches());
    await act(async () => {
      await result.current.syncBatches({});
    });

    const url = String(mockApiFetch.mock.calls[0][0]);
    expect(url).not.toContain("page=");
    expect(url).not.toContain("limit=");
    expect(result.current.batches).toHaveLength(2);
    expect(result.current.total).toBe(2);
    expect(result.current.totalPages).toBe(1);
  });

  it("取得に失敗したらエラーを持ち、読込中は解除する", async () => {
    mockPagination.mockReturnValue({ paginationEnabled: false });
    mockApiFetch.mockRejectedValue(new Error("一覧を取得できません"));
    const useJournalBatches = await importHook();

    const { result } = renderHook(() => useJournalBatches());
    await act(async () => {
      await result.current.syncBatches({});
    });

    expect(result.current.error).toBe("一覧を取得できません");
    expect(result.current.loading).toBe(false);
  });
});

describe("useJournalBatches(並び替え)", () => {
  it("同じ列を再度押すと昇順・降順が切り替わる", async () => {
    mockPagination.mockReturnValue({ paginationEnabled: false });
    mockApiFetch.mockResolvedValue([]);
    const useJournalBatches = await importHook();

    const { result } = renderHook(() => useJournalBatches());
    act(() => result.current.setSort("entryDate"));
    expect(result.current.sortBy).toBe("entryDate");
    expect(result.current.sortDirection).toBe("asc");

    act(() => result.current.setSort("entryDate"));
    expect(result.current.sortDirection).toBe("desc");

    act(() => result.current.setSort("amount"));
    expect(result.current.sortBy).toBe("amount");
    expect(result.current.sortDirection).toBe("asc");
  });

  it("追加指定(additive)は列を足し、同じ列なら向きだけ反転する", async () => {
    mockPagination.mockReturnValue({ paginationEnabled: false });
    const useJournalBatches = await importHook();

    const { result } = renderHook(() => useJournalBatches());
    act(() => result.current.setSort("entryDate"));
    act(() => result.current.setSort("amount", true));
    expect(result.current.sortKeys).toEqual([
      { key: "entryDate", direction: "asc" },
      { key: "amount", direction: "asc" },
    ]);

    act(() => result.current.setSort("entryDate", true));
    expect(result.current.sortKeys[0]).toEqual({ key: "entryDate", direction: "desc" });
  });

  it("並び順はsortBy/sortOrderとしてクエリに付ける", async () => {
    mockPagination.mockReturnValue({ paginationEnabled: false });
    mockApiFetch.mockResolvedValue([]);
    const useJournalBatches = await importHook();

    const { result } = renderHook(() => useJournalBatches());
    act(() => result.current.setSort("entryDate"));
    act(() => result.current.setSort("amount", true));
    await act(async () => {
      await result.current.syncBatches({});
    });

    const url = String(mockApiFetch.mock.calls[0][0]);
    expect(url).toContain("sortBy=entryDate%2Camount");
    expect(url).toContain("sortOrder=asc%2Casc");
  });
});

describe("useJournalBatches(ページ・件数)", () => {
  it("setPageは直前の検索条件のまま指定ページを取得する", async () => {
    mockPagination.mockReturnValue({ paginationEnabled: true });
    mockApiFetch.mockResolvedValue({ data: [], pagination: { total: 120, totalPages: 3 } });
    const useJournalBatches = await importHook();

    const { result } = renderHook(() => useJournalBatches());
    await act(async () => {
      await result.current.syncBatches({ startDate: "2026-09-01" });
    });

    act(() => result.current.setPage(2));

    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    const url = String(mockApiFetch.mock.calls[1][0]);
    expect(url).toContain("startDate=2026-09-01");
    expect(url).toContain("page=2");
    await waitFor(() => expect(result.current.page).toBe(2));
  });

  it("setLimitは件数を変えて1ページ目に戻す", async () => {
    mockPagination.mockReturnValue({ paginationEnabled: true });
    mockApiFetch.mockResolvedValue({ data: [], pagination: { total: 0, totalPages: 1 } });
    const useJournalBatches = await importHook();

    const { result } = renderHook(() => useJournalBatches());
    await act(async () => {
      await result.current.syncBatches({});
    });

    act(() => result.current.setLimit(100));

    await waitFor(() => expect(result.current.limit).toBe(100));
    const url = String(mockApiFetch.mock.calls[mockApiFetch.mock.calls.length - 1][0]);
    expect(url).toContain("limit=100");
    expect(url).toContain("page=1");
  });
});
