import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act, type RenderHookOptions } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { useTemporaryHoldings, holdingsQuery, EMPTY_HOLDING_FILTERS } from "./useTemporaryHoldings";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
function renderHook<R, P>(callback: (props: P) => R, options: RenderHookOptions<P> = {}) {
  return rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });
}

// TSK-019: useTemporaryHoldings のテスト(検索条件からクエリを作る・enabled時のみ取得・名称の引き当て・エラー表示)
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("holdingsQuery", () => {
  it("初期条件(全区分以外の絞り込みは保管中のみ)からは status だけが付く", () => {
    expect(holdingsQuery(EMPTY_HOLDING_FILTERS)).toBe("status=HOLDING");
  });

  it("all は送らず、キーワードは前後の空白を除いて送る", () => {
    expect(
      holdingsQuery({ category: "all", status: "all", warehouseId: "", keyword: "  ABC  " }),
    ).toBe("keyword=ABC");
    expect(
      holdingsQuery({ category: "DAMAGED", status: "RETURNED", warehouseId: "WH-1", keyword: "   " }),
    ).toBe("category=DAMAGED&status=RETURNED&warehouseId=WH-1");
  });
});

describe("useTemporaryHoldings", () => {
  it("enabled=false の間は一覧も倉庫・取引先も取得しない", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useTemporaryHoldings(false));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.holdings).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it("有効化すると保管中の一覧を取得し、倉庫・取引先の名前で引き当てる", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/temporary-holdings")) return json([{ id: "TH-1", partnerId: "P-1" }]);
      if (url.startsWith("/api/warehouses")) return json([{ id: "WH-1", name: "本社倉庫" }]);
      // 取引先は全件を読まず、一覧に出す取引先の id だけ by-ids で読む(PERF-13)
      if (url.startsWith("/api/partners/by-ids")) return json([{ id: "P-1", name: "取引先A", type: "CUSTOMER", status: "active" }]);
      return json([], 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useTemporaryHoldings(true));

    await waitFor(() => expect(result.current.holdings).toEqual([{ id: "TH-1", partnerId: "P-1" }]));
    expect(result.current.query).toBe("status=HOLDING");
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toContain("/api/temporary-holdings?status=HOLDING");
    await waitFor(() => expect(result.current.warehouses).toEqual([{ id: "WH-1", name: "本社倉庫" }]));
    expect(result.current.warehouseName("WH-1")).toBe("本社倉庫");
    // 見つからないIDはIDをそのまま返す。空は空文字
    expect(result.current.warehouseName("WH-X")).toBe("WH-X");
    await waitFor(() => expect(result.current.partnerName("P-1")).toBe("取引先A"));
    expect(result.current.partnerName(null)).toBe("");
  });

  it("検索条件を変えると、その条件でもう一度取得する", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useTemporaryHoldings(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.setFilters({ ...EMPTY_HOLDING_FILTERS, category: "DAMAGED", status: "all" });
    });
    await waitFor(() =>
      expect(fetchMock.mock.calls.map((c) => String(c[0]))).toContain("/api/temporary-holdings?category=DAMAGED"),
    );
    expect(result.current.query).toBe("category=DAMAGED");
  });

  it("一覧の取得に失敗するとerrorに設定され、holdingsは空のまま", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith("/api/temporary-holdings")) return json({ message: "権限がありません" }, 403);
        return json([]);
      }),
    );
    const { result } = renderHook(() => useTemporaryHoldings(true));
    await waitFor(() => expect(result.current.error).toBe("権限がありません"));
    expect(result.current.holdings).toEqual([]);
    expect(result.current.loading).toBe(false);
  });
});
