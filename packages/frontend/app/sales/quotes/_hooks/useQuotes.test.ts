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

describe("useQuotes: 取引先・品目は全件を読まない(PERF-13)", () => {
  it("取引先・品目の一覧(/api/partners・/api/products)は読まず、候補検索と by-ids で読む", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useQuotes({ canRead: true, permsLoading: false }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const urls = fetchSpy.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.some((u) => u.startsWith("/api/products") || u.startsWith("/api/partners"))).toBe(false);
    expect(result.current).not.toHaveProperty("products");
    expect(result.current).not.toHaveProperty("partners");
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
