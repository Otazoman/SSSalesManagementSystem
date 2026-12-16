import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act, type RenderHookOptions } from "@testing-library/react";
import { useDisposalHistory } from "./useDisposalHistory";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const renderHook = <P, R>(callback: (props: P) => R, options?: RenderHookOptions<P>) =>
  rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

// TSK-019: useDisposalHistory のテスト(有効化前は一覧を取らない・品目/倉庫の条件をクエリへ載せる・条件クリア・廃棄一覧の取り込み)
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function disposalCalls(fetchMock: { mock: { calls: unknown[][] } }) {
  return fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/stock-disposals"));
}

describe("useDisposalHistory", () => {
  it("enabled=false の間は廃棄一覧を取得しない", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useDisposalHistory(false));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(disposalCalls(fetchMock)).toEqual([]);
  });

  it("品目と倉庫の条件をクエリとCSVのURLに載せる", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useDisposalHistory(true));
    await waitFor(() => expect(disposalCalls(fetchMock)).toContain("/api/stock-disposals?page=1&limit=50"));

    act(() => {
      result.current.setItemId("ITEM-1");
      result.current.setWarehouseId("WH-1");
    });
    await waitFor(() =>
      expect(disposalCalls(fetchMock)).toContain("/api/stock-disposals?itemId=ITEM-1&warehouseId=WH-1&page=1&limit=50"),
    );
    expect(result.current.csvDownloadUrl).toBe("/api/stock-disposals/csv-download?itemId=ITEM-1&warehouseId=WH-1");
  });

  it("取得結果を disposals に入れる", async () => {
    const record = {
      id: "D1",
      itemId: "ITEM-1",
      warehouseId: "WH-1",
      locationId: "LOC-1",
      lotNumber: "NONE",
      accountCode: "ACC-1",
      qualityStatus: "DAMAGED",
      quantity: 1,
      status: "CONFIRMED",
      memo: null,
      createdBy: "E001",
      createdAt: "2026-11-20T00:00:00.000Z",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).startsWith("/api/stock-disposals") ? json([record]) : json([]),
      ),
    );
    const { result } = renderHook(() => useDisposalHistory(true));
    await waitFor(() => expect(result.current.disposals.map((d) => d.id)).toEqual(["D1"]));
  });

  it("clearFilters で品目・ロケーション・倉庫を空に戻す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([])));
    const { result } = renderHook(() => useDisposalHistory(false));
    act(() => {
      result.current.setItemId("ITEM-1");
      result.current.setLocationId("LOC-1");
      result.current.setWarehouseId("WH-1");
    });
    act(() => result.current.clearFilters());
    expect(result.current.itemId).toBe("");
    expect(result.current.locationId).toBe("");
    expect(result.current.warehouseId).toBe("");
  });
});
