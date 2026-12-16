import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act, type RenderHookOptions } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { useInventoryHistory } from "./useInventoryHistory";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
function renderHook<R, P>(callback: (props: P) => R, options: RenderHookOptions<P> = {}) {
  return rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });
}

// TSK-019: useInventoryHistory のテスト(入庫/出庫の切替でURLが変わる・倉庫変更でロケーションを絞る・行の明細展開はキャッシュする・明細取得失敗の表示・条件クリア)
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function historyCalls(fetchMock: ReturnType<typeof vi.fn>, prefix: string) {
  return fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith(prefix));
}

describe("useInventoryHistory", () => {
  it("enabled=false の間は入庫の一覧を取得しない", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useInventoryHistory(false));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(historyCalls(fetchMock, "/api/stock-receipts")).toEqual([]);
  });

  it("出庫に切り替えると出庫の一覧URLを使い、ページは1に戻す", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useInventoryHistory(true, "receipt"));
    await waitFor(() => expect(historyCalls(fetchMock, "/api/stock-receipts")).toContain("/api/stock-receipts?page=1&limit=50"));

    act(() => result.current.setHistoryType("shipment"));
    await waitFor(() => expect(historyCalls(fetchMock, "/api/stock-shipments")).toContain("/api/stock-shipments?page=1&limit=50"));
    expect(result.current.historyType).toBe("shipment");
    expect(result.current.csvDownloadUrl).toBe("/api/stock-shipments/csv-download");
  });

  // PERF-15: ロケーション・作成者は全件を読まない(候補検索で選ぶ)。倉庫が変わったら、選んでいたロケーションを外す
  it("ロケーション・ユーザーの一覧は読まない", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useInventoryHistory(false));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.some((u) => u.startsWith("/api/locations") || u.startsWith("/api/users"))).toBe(false);
    expect(Object.keys(result.current)).not.toContain("locations");
    expect(Object.keys(result.current)).not.toContain("users");
  });

  it("倉庫を変えると、選んでいたロケーションを外す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([])));
    const { result } = renderHook(() => useInventoryHistory(false));

    act(() => result.current.setWarehouseId("WH-1"));
    act(() => result.current.setLocationId("LOC-1"));
    act(() => result.current.setWarehouseId("WH-2"));
    expect(result.current.locationId).toBe("");
  });

  it("行を展開すると明細を取得して保持し、もう一度押すと閉じる(再取得はしない)", async () => {
    const detail = { header: { id: "R1" }, items: [] };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input) === "/api/stock-receipts/R1" ? json(detail) : json([]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useInventoryHistory(false));

    await act(async () => {
      await result.current.toggleExpand("R1");
    });
    expect(result.current.expandedId).toBe("R1");
    expect(result.current.detailCache["R1"]).toEqual(detail);

    await act(async () => {
      await result.current.toggleExpand("R1");
    });
    expect(result.current.expandedId).toBeNull();
    expect(historyCalls(fetchMock, "/api/stock-receipts/R1")).toHaveLength(1);
  });

  it("明細の取得に失敗すると detailError にメッセージを入れる", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "明細が見つかりません" }, 404)));
    const { result } = renderHook(() => useInventoryHistory(false));
    await act(async () => {
      await result.current.toggleExpand("R9");
    });
    expect(result.current.detailError).toBe("明細が見つかりません");
    expect(result.current.detailLoading).toBe(false);
  });

  it("clearFilters で倉庫・ロケーション・取引先などの条件を空に戻す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([])));
    const { result } = renderHook(() => useInventoryHistory(false));
    act(() => {
      result.current.setStatus("CONFIRMED");
      result.current.setWarehouseId("WH-1");
      result.current.setPartnerId("P1");
    });
    act(() => result.current.clearFilters());
    expect(result.current.status).toBe("");
    expect(result.current.warehouseId).toBe("");
    expect(result.current.partnerId).toBe("");
  });
});
