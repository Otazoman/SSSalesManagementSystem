import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act, type RenderHookOptions } from "@testing-library/react";
import { useReturnHistory } from "./useReturnHistory";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const renderHook = <P, R>(callback: (props: P) => R, options?: RenderHookOptions<P>) =>
  rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

// TSK-019: useReturnHistory のテスト(有効化前は一覧を取らない・方向/倉庫の条件をクエリとCSVURLへ載せる・条件クリア・マスタ取得失敗でも続行)
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function returnCalls(fetchMock: { mock: { calls: unknown[][] } }) {
  return fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/stock-returns"));
}

describe("useReturnHistory", () => {
  it("enabled=false の間は返品一覧を取得しない", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useReturnHistory(false));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(returnCalls(fetchMock)).toEqual([]);
  });

  it("方向と倉庫の条件はクエリと CSV の URL に載る", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useReturnHistory(true));
    await waitFor(() => expect(returnCalls(fetchMock)).toContain("/api/stock-returns?page=1&limit=50"));

    act(() => {
      result.current.setDirection("INBOUND");
      result.current.setWarehouseId("WH-1");
    });
    await waitFor(() =>
      expect(returnCalls(fetchMock)).toContain("/api/stock-returns?direction=INBOUND&warehouseId=WH-1&page=1&limit=50"),
    );
    expect(result.current.csvDownloadUrl).toBe(
      "/api/stock-returns/csv-download?direction=INBOUND&warehouseId=WH-1",
    );
  });

  it("一覧の取得結果を returns に入れる", async () => {
    const record = {
      id: "RET-1",
      itemId: "ITEM-1",
      warehouseId: "WH-1",
      locationId: "LOC-1",
      lotNumber: "NONE",
      accountCode: "ACC-1",
      qualityStatus: "NORMAL",
      direction: "OUTBOUND",
      quantity: 2,
      returnReason: null,
      returnDate: "2026-11-20T00:00:00.000Z",
      status: "CONFIRMED",
      memo: null,
      createdBy: "E001",
      createdAt: "2026-11-20T00:00:00.000Z",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).startsWith("/api/stock-returns") ? json([record]) : json([]),
      ),
    );
    const { result } = renderHook(() => useReturnHistory(true));
    await waitFor(() => expect(result.current.returns.map((r) => r.id)).toEqual(["RET-1"]));
  });

  it("clearFilters で方向・倉庫を含む全条件を空に戻す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([])));
    const { result } = renderHook(() => useReturnHistory(false));
    act(() => {
      result.current.setDirection("OUTBOUND");
      result.current.setWarehouseId("WH-1");
      result.current.setStatus("CONFIRMED");
    });
    act(() => result.current.clearFilters());
    expect(result.current.direction).toBe("");
    expect(result.current.warehouseId).toBe("");
    expect(result.current.status).toBe("");
  });

  // PERF-15: ロケーション・作成者は候補検索で選ぶため、マスタの全件は読まない(倉庫の取得の失敗だけ通知する)
  it("マスタの取得に失敗しても例外にならず、選択肢は空のまま(通知は倉庫だけ)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "エラー" }, 500)));
    const { result } = renderHook(() => useReturnHistory(false));
    await waitFor(() => expect(result.current.masterLoadFailures.map((f) => f.label)).toEqual(["倉庫マスタ"]));
    expect(result.current.warehouses).toEqual([]);
    expect(Object.keys(result.current)).not.toContain("users");
  });
});
