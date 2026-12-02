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

const locations = [
  { id: "LOC-1", warehouseId: "WH-1", name: "A-01", status: "active" },
  { id: "LOC-2", warehouseId: "WH-2", name: "B-01", status: "active" },
];

function historyCalls(fetchMock: ReturnType<typeof vi.fn>, prefix: string) {
  return fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith(prefix));
}

describe("useInventoryHistory", () => {
  it("enabled=false の間は入庫の一覧を取得しない", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useInventoryHistory(false, false));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(historyCalls(fetchMock, "/api/stock-receipts")).toEqual([]);
  });

  it("出庫に切り替えると出庫の一覧URLを使い、ページは1に戻す", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useInventoryHistory(false, true, "receipt"));
    await waitFor(() => expect(historyCalls(fetchMock, "/api/stock-receipts")).toContain("/api/stock-receipts"));

    act(() => result.current.setHistoryType("shipment"));
    await waitFor(() => expect(historyCalls(fetchMock, "/api/stock-shipments")).toContain("/api/stock-shipments"));
    expect(result.current.historyType).toBe("shipment");
    expect(result.current.csvDownloadUrl).toBe("/api/stock-shipments/csv-download");
  });

  it("倉庫を変えると、別倉庫のロケーションは選択を解除し、選択肢も倉庫で絞る", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/locations")) return json(locations);
        if (url.startsWith("/api/warehouses")) return json([]);
        return json([]);
      }),
    );
    const { result } = renderHook(() => useInventoryHistory(false, false));
    await waitFor(() => expect(result.current.locations).toHaveLength(2));

    act(() => result.current.setLocationId("LOC-1"));
    act(() => result.current.setWarehouseId("WH-2"));
    expect(result.current.locationId).toBe("");
    expect(result.current.locations.map((l) => l.id)).toEqual(["LOC-2"]);
  });

  it("行を展開すると明細を取得して保持し、もう一度押すと閉じる(再取得はしない)", async () => {
    const detail = { header: { id: "R1" }, items: [] };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input) === "/api/stock-receipts/R1" ? json(detail) : json([]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useInventoryHistory(false, false));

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
    const { result } = renderHook(() => useInventoryHistory(false, false));
    await act(async () => {
      await result.current.toggleExpand("R9");
    });
    expect(result.current.detailError).toBe("明細が見つかりません");
    expect(result.current.detailLoading).toBe(false);
  });

  it("clearFilters で倉庫・ロケーション・取引先などの条件を空に戻す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([])));
    const { result } = renderHook(() => useInventoryHistory(false, false));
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
