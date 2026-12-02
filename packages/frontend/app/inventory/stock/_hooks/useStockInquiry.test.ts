import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act, type RenderHookOptions } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { useStockInquiry } from "./useStockInquiry";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
function renderHook<R, P>(callback: (props: P) => R, options: RenderHookOptions<P> = {}) {
  return rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });
}

// TSK-019: useStockInquiry のテスト(enabled時のみマスタ・在庫を取得・倉庫でロケーションを絞る・倉庫変更時の選択解除・条件クリア・マスタ失敗の表示)
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const warehouses = [
  { id: "WH-1", name: "本社倉庫", warehouseType: "NORMAL", status: "active" },
  { id: "WH-2", name: "第2倉庫", warehouseType: "NORMAL", status: "active" },
];
const locations = [
  { id: "LOC-1", warehouseId: "WH-1", name: "A-01", status: "active" },
  { id: "LOC-2", warehouseId: "WH-2", name: "B-01", status: "active" },
];

function routeFetch(extra?: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/warehouses")) return json(warehouses);
    if (url.startsWith("/api/locations")) return json(locations);
    if (url.startsWith("/api/products")) return json([]);
    if (url.startsWith("/api/stocks")) return json(extra?.stocks ?? []);
    return json([]);
  });
}

describe("useStockInquiry", () => {
  it("enabled=false の間はマスタも在庫も取得しない", () => {
    const fetchMock = routeFetch();
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useStockInquiry(false, false));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("倉庫を選ぶとロケーションの選択肢がその倉庫のものだけになる", async () => {
    vi.stubGlobal("fetch", routeFetch());
    const { result } = renderHook(() => useStockInquiry(false, true));
    await waitFor(() => expect(result.current.warehouses).toHaveLength(2));
    expect(result.current.locations.map((l) => l.id)).toEqual(["LOC-1", "LOC-2"]);

    act(() => result.current.setWarehouseId("WH-2"));
    expect(result.current.locations.map((l) => l.id)).toEqual(["LOC-2"]);
  });

  it("選択中のロケーションが別の倉庫に変わると、ロケーションの選択を解除する", async () => {
    vi.stubGlobal("fetch", routeFetch());
    const { result } = renderHook(() => useStockInquiry(false, true));
    await waitFor(() => expect(result.current.locations).toHaveLength(2));

    act(() => result.current.setLocationId("LOC-1"));
    act(() => result.current.setWarehouseId("WH-2"));
    expect(result.current.locationId).toBe("");

    // 同じ倉庫に属するロケーションは残す
    act(() => result.current.setLocationId("LOC-2"));
    act(() => result.current.setWarehouseId("WH-2"));
    expect(result.current.locationId).toBe("LOC-2");
  });

  it("絞り込み条件はクエリとして在庫一覧の取得に使われる", async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useStockInquiry(false, true));
    await waitFor(() => expect(result.current.warehouses).toHaveLength(2));

    act(() => {
      result.current.setWarehouseId("WH-1");
      result.current.setQualityStatus("DAMAGED");
    });
    await waitFor(() =>
      expect(fetchMock.mock.calls.map((c) => String(c[0]))).toContain(
        "/api/stocks?warehouseId=WH-1&qualityStatus=DAMAGED",
      ),
    );
  });

  it("clearFilters で倉庫・ロケーション・品目・品質区分を空に戻す", async () => {
    vi.stubGlobal("fetch", routeFetch());
    const { result } = renderHook(() => useStockInquiry(false, true));
    await waitFor(() => expect(result.current.warehouses).toHaveLength(2));
    act(() => {
      result.current.setWarehouseId("WH-1");
      result.current.setItemId("ITEM-1");
      result.current.setQualityStatus("DAMAGED");
    });
    act(() => result.current.clearFilters());
    expect(result.current.warehouseId).toBe("");
    expect(result.current.itemId).toBe("");
    expect(result.current.qualityStatus).toBe("");
  });

  it("マスタの取得に失敗するとエラーメッセージを masterError に入れる", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "マスタ取得エラー" }, 500)));
    const { result } = renderHook(() => useStockInquiry(false, true));
    await waitFor(() => expect(result.current.masterError).toBe("マスタ取得エラー"));
  });
});
