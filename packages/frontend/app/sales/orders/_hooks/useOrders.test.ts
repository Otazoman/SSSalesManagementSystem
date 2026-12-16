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

describe("useOrders: 取引先・品目は全件を読まない(PERF-13)", () => {
  it("取引先・品目の一覧(/api/partners・/api/products)は読まず、候補検索と by-ids で読む", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useOrders({ canRead: true, permsLoading: false }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const urls = fetchSpy.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.some((u) => u.startsWith("/api/products") || u.startsWith("/api/partners"))).toBe(false);
    expect(result.current).not.toHaveProperty("products");
    expect(result.current).not.toHaveProperty("partners");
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
