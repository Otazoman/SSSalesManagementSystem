import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act, type RenderHookOptions } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { useStockTransfers } from "./useStockTransfers";
import { byIdsBody } from "../../_test-support/master-lookup-fixtures";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
function renderHook<R, P>(callback: (props: P) => R, options: RenderHookOptions<P> = {}) {
  return rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });
}

// TSK-019: useStockTransfers のテスト(進行中の絞り込み・直送倉庫の除外・名称の引き当て・再読込)
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

const transfers = [
  { id: "T1", status: "SHIPPING_PENDING", items: [] },
  { id: "T2", status: "IN_TRANSIT", items: [] },
  { id: "T3", status: "PARTIALLY_RECEIVED", items: [] },
  { id: "T4", status: "COMPLETED", items: [] },
];

function transferCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/stock-transfers"));
}

describe("useStockTransfers", () => {
  it("enabled=false の間は何も取得しない", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useStockTransfers(false));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("初期表示の進行中(open)は完了済みを除き、クエリは付けない", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/stock-transfers")) return json(transfers);
      return json([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useStockTransfers(true));
    await waitFor(() => expect(result.current.transfers.map((t) => t.id)).toEqual(["T1", "T2", "T3"]));
    expect(transferCalls(fetchMock)).toEqual(["/api/stock-transfers"]);
    expect(result.current.error).toBe("");
  });

  it("状態を all にすると全件を表示し、状態をクエリで送る", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith("/api/stock-transfers")) return json(transfers);
      return json([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useStockTransfers(true));
    await waitFor(() => expect(result.current.transfers).toHaveLength(3));

    act(() => result.current.setStatus("all"));
    await waitFor(() => expect(result.current.transfers).toHaveLength(4));
    expect(transferCalls(fetchMock)).toContain("/api/stock-transfers");

    act(() => result.current.setStatus("COMPLETED"));
    await waitFor(() => expect(transferCalls(fetchMock)).toContain("/api/stock-transfers?status=COMPLETED"));
  });

  it("倉庫を選ぶと warehouseId を送り、直送倉庫(DIRECT)は選択肢から外す", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/warehouses")) {
        return json([
          { id: "WH-1", name: "本社倉庫", warehouseType: "NORMAL" },
          { id: "WH-D", name: "直送", warehouseType: "DIRECT" },
        ]);
      }
      return json([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useStockTransfers(true));
    await waitFor(() => expect(result.current.warehouses.map((w) => w.id)).toEqual(["WH-1"]));

    act(() => result.current.setWarehouseId("WH-1"));
    await waitFor(() => expect(transferCalls(fetchMock)).toContain("/api/stock-transfers?warehouseId=WH-1"));
    expect(result.current.warehouseName("WH-1")).toBe("本社倉庫");
    expect(result.current.warehouseName(null)).toBe("");
  });

  it("名称の引き当てで見つからないIDはIDをそのまま返す(品目は一覧の移動の品目の id だけ by-ids で読む)", async () => {
    const productRows = [{ id: "ITEM-1", name: "ボルトA", status: "active" }];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/locations")) return json([{ id: "LOC-1", name: "A-01" }]);
      if (url.startsWith("/api/products/by-ids")) return json(byIdsBody(productRows, url));
      if (url.startsWith("/api/stock-transfers")) {
        return json([{ id: "T1", status: "IN_TRANSIT", items: [{ itemId: "ITEM-1" }] }]);
      }
      return json([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useStockTransfers(true));
    await waitFor(() => expect(result.current.productName("ITEM-1")).toBe("ボルトA"));
    expect(fetchMock.mock.calls.map((c) => String(c[0])).some((u) => u === "/api/products" || u.startsWith("/api/products?"))).toBe(false);
    expect(result.current.productName("ITEM-X")).toBe("ITEM-X");
    expect(result.current.locationName("LOC-1")).toBe("A-01");
    expect(result.current.locationName("LOC-X")).toBe("LOC-X");
    expect(result.current.locationName(null)).toBe("");
  });

  it("reload で同じ条件のまま取り直す", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith("/api/stock-transfers")) return json([]);
      return json([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useStockTransfers(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const before = transferCalls(fetchMock).length;

    act(() => result.current.reload());
    await waitFor(() => expect(transferCalls(fetchMock).length).toBe(before + 1));
  });

  it("一覧の取得に失敗すると error に設定する", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith("/api/stock-transfers")) return json({ message: "サーバーエラー" }, 500);
        return json([]);
      }),
    );
    const { result } = renderHook(() => useStockTransfers(true));
    await waitFor(() => expect(result.current.error).toBe("サーバーエラー"));
    expect(result.current.transfers).toEqual([]);
  });
});
