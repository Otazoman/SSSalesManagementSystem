import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useOrders } from "./useOrders";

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

describe("useOrders: 一括メール送信の操作者", () => {
  it("操作者にはログイン中のユーザーIDを送る(固定文字列 CURRENT_USER は送らない)", async () => {
    mockPermission.user = { id: "LOGIN-USER-1" };
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse({ message: "ok" }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useOrders({ canRead: false, permsLoading: false }));

    await act(async () => {
      await result.current.handleBulkMailSend(["ORDER-1"]);
    });

    const call = fetchSpy.mock.calls.find((c) => String(c[0]) === "/api/sales-orders/bulk-send-email");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ orderIds: ["ORDER-1"], fallbackOperatorId: "LOGIN-USER-1" });
  });

  it("ログイン情報がまだ読み込めていないときは fallbackOperatorId を送らない", async () => {
    mockPermission.user = null;
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse({ message: "ok" }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useOrders({ canRead: false, permsLoading: false }));

    await act(async () => {
      await result.current.handleBulkMailSend(["ORDER-1"]);
    });

    const call = fetchSpy.mock.calls.find((c) => String(c[0]) === "/api/sales-orders/bulk-send-email");
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body).toEqual({ orderIds: ["ORDER-1"] });
    expect(body).not.toHaveProperty("fallbackOperatorId");
    mockPermission.user = { id: "LOGIN-USER-1" };
  });
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useOrders: 品目マスタ取得(fetchProducts)", () => {
  it("GET /api/productsのstandardSalesPriceをProductMaster.priceへ変換する", async () => {
    // useQuotes.tsのfetchProductsと同じ方針。products.repository.tsは
    // standardSalesPrice/standardPurchasePriceで返すため、`price`キーへの変換が必要
    const fetchSpy = vi.fn(async (url: string) => {
      const u = url.toString();
      if (u.includes("/api/products")) {
        return jsonResponse([
          { id: "PROD-1", name: "品目A", standardSalesPrice: 800, baseUnitCode: "PCS" },
        ]);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useOrders({ canRead: true, permsLoading: false }));

    await waitFor(() => expect(result.current.products).toHaveLength(1));
    expect(result.current.products[0].price).toBe(800);
  });
});

describe("useOrders: 得意先特価取得(fetchSpecialPrice)", () => {
  it("/api/product-pricesをpartnerId=で呼び出す(customerId=は旧backendのvalibotスキーマに存在しないパラメータ名)", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse([]),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useOrders({ canRead: false, permsLoading: false }));

    await result.current.fetchSpecialPrice("PARTNER-1", "PROD-1", 5);

    const calledUrl = fetchSpy.mock.calls.map((c) => String(c[0])).find((u) => u.includes("/api/product-prices"));
    expect(calledUrl).toContain("partnerId=PARTNER-1");
    expect(calledUrl).not.toContain("customerId=");
  });
});
