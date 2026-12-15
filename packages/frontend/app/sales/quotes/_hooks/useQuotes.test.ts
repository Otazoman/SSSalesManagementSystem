import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act } from "@testing-library/react";
import { useQuotes } from "./useQuotes";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

const { mockPermission } = vi.hoisted(() => ({
  mockPermission: { user: { id: "LOGIN-USER-1" } as { id: string } | null },
}));
vi.mock("../../../_shared/app/permission-context", () => ({
  usePermissionContext: () => ({ user: mockPermission.user }),
}));
vi.mock("../../../_shared/report-pdf/issue-report-pdf", () => ({
  sendWithIssuedPdf: vi.fn(),
  bulkSendWithIssuedPdf: async (_api: string, ids: string[], send: (ids: string[]) => Promise<unknown>) => send(ids),
}));

describe("useQuotes: 一括メール送信の操作者", () => {
  it("操作者にはログイン中のユーザーIDを送る(固定文字列 CURRENT_USER は送らない)", async () => {
    mockPermission.user = { id: "LOGIN-USER-1" };
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse({ message: "ok" }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useQuotes({ canRead: false, permsLoading: false }));

    await act(async () => {
      await result.current.handleBulkMailSend(["QUOTE-1"]);
    });

    const call = fetchSpy.mock.calls.find((c) => String(c[0]) === "/api/quotes/bulk-send-email");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ quoteIds: ["QUOTE-1"], fallbackOperatorId: "LOGIN-USER-1" });
  });

  it("ログイン情報がまだ読み込めていないときは fallbackOperatorId を送らない", async () => {
    mockPermission.user = null;
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse({ message: "ok" }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useQuotes({ canRead: false, permsLoading: false }));

    await act(async () => {
      await result.current.handleBulkMailSend(["QUOTE-1"]);
    });

    const call = fetchSpy.mock.calls.find((c) => String(c[0]) === "/api/quotes/bulk-send-email");
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body).toEqual({ quoteIds: ["QUOTE-1"] });
    expect(body).not.toHaveProperty("fallbackOperatorId");
    mockPermission.user = { id: "LOGIN-USER-1" };
  });
});

const renderHook: typeof rtlRenderHook = (callback, options) => rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useQuotes: 取引先マスタ取得の失敗時(BUG-169)", () => {
  it("取引先の取得に失敗したら、架空の取引先を出さず選択肢は空・エラーは console に出す(受注・売上と同じ)", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchSpy = vi.fn(async (url: string) => {
      const u = url.toString();
      if (u.includes("/api/partners")) {
        return jsonResponse({ message: "error" }, 500);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useQuotes({ canRead: true, permsLoading: false }));

    await waitFor(() =>
      expect(consoleSpy).toHaveBeenCalledWith("取引先マスタの取得に失敗しました", expect.anything()),
    );
    expect(result.current.partners).toEqual([]);
    expect(result.current.partners.some((p) => p.id.startsWith("CUSTOMER-"))).toBe(false);
    consoleSpy.mockRestore();
  });
});

describe("useQuotes: 品目マスタ取得(fetchProducts)", () => {
  it("GET /api/productsのstandardSalesPriceをProductMaster.priceへ変換する", async () => {
    // products.repository.tsのPRODUCT_SELECT_COLUMNSはstandardSalesPrice/standardPurchasePriceで
    // 返す。ProductMasterの`price`はbackendに存在しないキーのため、変換しないと常に0になる
    const fetchSpy = vi.fn(async (url: string) => {
      const u = url.toString();
      if (u.includes("/api/products")) {
        return jsonResponse([
          { id: "PROD-1", name: "品目A", standardSalesPrice: 1200, baseUnitCode: "PCS" },
        ]);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useQuotes({ canRead: true, permsLoading: false }));

    await waitFor(() => expect(result.current.products).toHaveLength(1));
    expect(result.current.products[0].price).toBe(1200);
  });

  it("standardSalesPriceが未設定(標準価格未登録)の場合は0にフォールバックする", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      const u = url.toString();
      if (u.includes("/api/products")) {
        return jsonResponse([{ id: "PROD-2", name: "品目B" }]);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useQuotes({ canRead: true, permsLoading: false }));

    await waitFor(() => expect(result.current.products).toHaveLength(1));
    expect(result.current.products[0].price).toBe(0);
  });
});

describe("useQuotes: 得意先特価取得(fetchSpecialPrice)", () => {
  it("/api/product-pricesをpartnerId=で呼び出す(customerId=は旧backendのvalibotスキーマに存在しないパラメータ名)", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse([]),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useQuotes({ canRead: false, permsLoading: false }));

    await result.current.fetchSpecialPrice("CUST-1", "PROD-1", 3);

    const calledUrl = fetchSpy.mock.calls.map((c) => String(c[0])).find((u) => u.includes("/api/product-prices"));
    expect(calledUrl).toContain("partnerId=CUST-1");
    expect(calledUrl).not.toContain("customerId=");
  });

  it("特別単価の取得: 取引先・品目の番号を URL に入れる時に encodeURIComponent で変換する(1回だけ)", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse([]),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useQuotes({ canRead: false, permsLoading: false }));

    await result.current.fetchSpecialPrice("CUST&1 #", "PROD/2%", 3);

    const calledUrl = fetchSpy.mock.calls.map((c) => String(c[0])).find((u) => u.includes("/api/product-prices"));
    expect(calledUrl).toBe("/api/product-prices?partnerId=CUST%261%20%23&itemId=PROD%2F2%25&quantity=3");
  });
});
