// TSK-019: usePayment のテスト(支払一覧の検索条件・ページング・並び順・CSV出力/取込・仕入先マスタ取得)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { usePayment } from "./usePayment";
import { todayJst } from "../../../_shared/jst-date";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const { paginationState } = vi.hoisted(() => ({ paginationState: { enabled: true } }));
vi.mock("../../../_shared/hooks/use-pagination-setting", () => ({
  usePaginationSetting: () => ({ paginationEnabled: paginationState.enabled, loading: false }),
}));

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubFetch(handler?: (url: string) => Response | undefined) {
  const spy = vi.fn<FetchMock>(async (input) => {
    const url = String(input);
    const res = handler?.(url);
    if (res) return res;
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

function urlsCalled(spy: ReturnType<typeof vi.fn>) {
  return spy.mock.calls.map((c) => String(c[0]));
}

beforeEach(() => {
  paginationState.enabled = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("usePayment: マスタの取得", () => {
  it("仕入先は SUPPLIER と BOTH を区分ごとに取得する", async () => {
    const spy = stubFetch();

    renderHook(() => usePayment({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(urlsCalled(spy)).toContain("/api/partners?type=BOTH"));
    expect(urlsCalled(spy)).toContain("/api/partners?type=SUPPLIER");
  });

  it("閲覧権限が無いときは何も取りに行かない", async () => {
    const spy = stubFetch();

    const { result } = renderHook(() => usePayment({ canRead: false, permsLoading: false }), { wrapper: SwrTestWrapper });
    await act(async () => {
      await result.current.syncPayments({ keyword: "A" });
    });

    expect(spy).not.toHaveBeenCalled();
  });
});

describe("usePayment: 一覧の検索・ページング", () => {
  it("空欄と all の条件は外し、ページとページ件数を付けて /api/purchase-payments を呼ぶ", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => usePayment({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.syncPayments({ supplierId: "SUP-1", status: "all", keyword: "" });
    });

    const listUrl = urlsCalled(spy).find((u) => u.startsWith("/api/purchase-payments?")) as string;
    const params = new URL(listUrl, "http://localhost").searchParams;
    expect(params.get("supplierId")).toBe("SUP-1");
    expect(params.has("status")).toBe(false);
    expect(params.has("keyword")).toBe(false);
    expect(params.get("page")).toBe("1");
    expect(params.get("limit")).toBe("50");
  });

  it("ページングが無効の会社では page / limit を付けない", async () => {
    paginationState.enabled = false;
    const spy = stubFetch();
    const { result } = renderHook(() => usePayment({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.syncPayments({ keyword: "A" });
    });

    expect(urlsCalled(spy)).toContain("/api/purchase-payments?keyword=A");
  });

  it("ページ形式の応答は件数とページ数を反映し、setPage は直前の検索条件を引き継ぐ", async () => {
    const spy = stubFetch((url) =>
      url.startsWith("/api/purchase-payments?")
        ? jsonResponse({ data: [{ id: "P-1" }], pagination: { total: 75, totalPages: 2 } })
        : undefined,
    );
    const { result } = renderHook(() => usePayment({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.syncPayments({ keyword: "A" });
    });
    expect(result.current.payments).toHaveLength(1);
    expect(result.current.total).toBe(75);
    expect(result.current.totalPages).toBe(2);

    await act(async () => {
      result.current.setPage(2);
    });

    await waitFor(() => expect(result.current.page).toBe(2));
    const lastListUrl = urlsCalled(spy).filter((u) => u.startsWith("/api/purchase-payments?")).at(-1) as string;
    const params = new URL(lastListUrl, "http://localhost").searchParams;
    expect(params.get("keyword")).toBe("A");
    expect(params.get("page")).toBe("2");
  });

  it("並び順を指定すると sortBy / sortOrder を付ける", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => usePayment({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    act(() => result.current.setSort("paymentDate"));
    await act(async () => {
      await result.current.syncPayments({});
    });

    const listUrl = urlsCalled(spy).find((u) => u.startsWith("/api/purchase-payments?")) as string;
    const params = new URL(listUrl, "http://localhost").searchParams;
    expect(params.get("sortBy")).toBe("paymentDate");
    expect(params.get("sortOrder")).toBe("asc");
  });
});

describe("usePayment: CSVのダウンロード", () => {
  it("/api/purchase-payments/csv-download を取得し、今日の日付入りのファイル名で保存する", async () => {
    const spy = stubFetch((url) =>
      url === "/api/purchase-payments/csv-download" ? new Response(new Blob(["a,b"]), { status: 200 }) : undefined,
    );
    const createSpy = vi.fn(() => "blob:payment-dummy");
    const revokeSpy = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createSpy, revokeObjectURL: revokeSpy }));
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(`${this.getAttribute("download")}|${this.href}`);
    });
    const { result } = renderHook(() => usePayment({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.handleExportCSV();
    });

    const csvCall = spy.mock.calls.find((c) => String(c[0]) === "/api/purchase-payments/csv-download");
    expect(csvCall?.[1]).toMatchObject({ method: "GET", credentials: "include" });
    expect(downloads).toEqual([`payment_export_${todayJst()}.csv|blob:payment-dummy`]);
    expect(revokeSpy).toHaveBeenCalledWith("blob:payment-dummy");
    expect(result.current.message).toBe("📊 CSVファイルのダウンロードが完了しました");
  });

  it("CSV生成が失敗したらエラーを出す", async () => {
    stubFetch((url) => (url === "/api/purchase-payments/csv-download" ? new Response("", { status: 500 }) : undefined));
    const { result } = renderHook(() => usePayment({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.handleExportCSV();
    });

    expect(result.current.error).toBe("サーバー側でのCSV生成に失敗しました");
  });
});

describe("usePayment: CSVの取込", () => {
  it("既定の取込先へ FormData で POST し、成功メッセージを出す", async () => {
    const spy = stubFetch((url) =>
      url === "/api/purchase-payments/bulk-register" ? jsonResponse({ message: "2件取り込みました" }) : undefined,
    );
    const { result } = renderHook(() => usePayment({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    let ok = false;
    await act(async () => {
      ok = await result.current.handleImportCSV(new File(["a,b"], "payment.csv"));
    });

    expect(ok).toBe(true);
    const call = spy.mock.calls.find((c) => String(c[0]) === "/api/purchase-payments/bulk-register");
    expect(call?.[1]?.body).toBeInstanceOf(FormData);
    expect(result.current.message).toBe("2件取り込みました");
  });

  it("取込に失敗したらエラーを出し、false を返す", async () => {
    stubFetch((url) => (url === "/api/purchase-payments/bulk-register" ? jsonResponse({ message: "金額が不正です" }, 400) : undefined));
    const { result } = renderHook(() => usePayment({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    let ok = true;
    await act(async () => {
      ok = await result.current.handleImportCSV(new File(["a"], "x.csv"));
    });

    expect(ok).toBe(false);
    expect(result.current.error).toBe("金額が不正です");
  });
});
