// TSK-019: useBilling のテスト(請求一覧の検索条件・ページング・並び順・CSV出力/取込・マスタ取得)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook as rtlRenderHook, act, waitFor } from "@testing-library/react";
import { useBilling } from "./useBilling";
import { todayJst } from "shared/date/jst-date";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

const renderHook: typeof rtlRenderHook = (callback, options) => rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });


function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// マウント時のマスタ取得(取引先・税区分)は空配列で返し、一覧の取得だけを検証する
function stubFetch(handler?: (url: string) => Response | undefined) {
  const spy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async (input) => {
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
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useBilling: マスタの取得", () => {
  it("取引先は CUSTOMER と BOTH を区分ごとに取得し、税区分も取得する", async () => {
    const spy = stubFetch();

    renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    await waitFor(() => expect(urlsCalled(spy)).toContain("/api/tax-categories"));
    expect(urlsCalled(spy)).toContain("/api/partners?type=CUSTOMER");
    expect(urlsCalled(spy)).toContain("/api/partners?type=BOTH");
  });

  it("権限の読み込み中や閲覧権限が無いときはマスタも一覧も取りに行かない", async () => {
    const spy = stubFetch();

    const { result } = renderHook(() => useBilling({ canRead: false, permsLoading: false }));
    await act(async () => {
      await result.current.syncBillings({ keyword: "A" });
    });

    expect(spy).not.toHaveBeenCalled();
  });
});

describe("useBilling: 一覧の検索・ページング", () => {
  it("空欄と all の条件は外し、ページとページ件数を付けて /api/sales-billing を呼ぶ", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.syncBillings({ customerId: "CUST-1", status: "all", keyword: "" });
    });

    const listUrl = urlsCalled(spy).find((u) => u.startsWith("/api/sales-billing?"));
    expect(listUrl).toBeDefined();
    const params = new URL(listUrl as string, "http://localhost").searchParams;
    expect(params.get("customerId")).toBe("CUST-1");
    expect(params.has("status")).toBe(false);
    expect(params.has("keyword")).toBe(false);
    expect(params.get("page")).toBe("1");
    expect(params.get("limit")).toBe("50");
  });

  // PERF-12: ページ送りは常時ON(会社設定による切り替えは廃止)。検索の URL に page=1 と limit を付ける
  it("検索の URL に page=1 と limit を付ける(ページ送りは常時ON)", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.syncBillings({ keyword: "A" });
    });

    const listUrl = urlsCalled(spy).find((u) => u.startsWith("/api/sales-billing?")) as string;
    expect(listUrl).toBe("/api/sales-billing?keyword=A&page=1&limit=50");
  });

  it("ページ形式の応答は件数とページ数を反映し、setPage は直前の検索条件を引き継ぐ", async () => {
    const spy = stubFetch((url) => {
      if (url.startsWith("/api/sales-billing?")) {
        return jsonResponse({ data: [{ id: "B-1" }, { id: "B-2" }], pagination: { total: 120, totalPages: 3 } });
      }
      return undefined;
    });
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.syncBillings({ keyword: "A" });
    });
    expect(result.current.billings).toHaveLength(2);
    expect(result.current.total).toBe(120);
    expect(result.current.totalPages).toBe(3);

    await act(async () => {
      result.current.setPage(2);
    });

    await waitFor(() => expect(result.current.page).toBe(2));
    const lastListUrl = urlsCalled(spy).filter((u) => u.startsWith("/api/sales-billing?")).at(-1) as string;
    const params = new URL(lastListUrl, "http://localhost").searchParams;
    expect(params.get("keyword")).toBe("A");
    expect(params.get("page")).toBe("2");
  });

  it("setLimit は件数を変えて1ページ目から取り直す", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));
    await act(async () => {
      await result.current.syncBillings({ keyword: "A" });
    });

    await act(async () => {
      result.current.setLimit(20);
    });

    await waitFor(() => expect(result.current.limit).toBe(20));
    expect(result.current.page).toBe(1);
    const lastListUrl = urlsCalled(spy).filter((u) => u.startsWith("/api/sales-billing?")).at(-1) as string;
    const params = new URL(lastListUrl, "http://localhost").searchParams;
    expect(params.get("limit")).toBe("20");
    expect(params.get("page")).toBe("1");
  });

  it("並び順を指定すると sortBy / sortOrder を付け、同じ列の再指定で向きを反転する", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    act(() => result.current.setSort("billingDate"));
    act(() => result.current.setSort("billingDate"));
    expect(result.current.sortBy).toBe("billingDate");
    expect(result.current.sortDirection).toBe("desc");

    await act(async () => {
      await result.current.syncBillings({});
    });

    const listUrl = urlsCalled(spy).find((u) => u.startsWith("/api/sales-billing?")) as string;
    const params = new URL(listUrl, "http://localhost").searchParams;
    expect(params.get("sortBy")).toBe("billingDate");
    expect(params.get("sortOrder")).toBe("desc");
  });
});

describe("useBilling: CSVのダウンロード", () => {
  it("/api/sales-billing/csv-download を取得し、今日の日付入りのファイル名で保存する", async () => {
    const spy = stubFetch((url) => {
      if (url === "/api/sales-billing/csv-download") {
        return new Response(new Blob(["a,b"]), { status: 200 });
      }
      return undefined;
    });
    const createSpy = vi.fn(() => "blob:billing-dummy");
    const revokeSpy = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createSpy, revokeObjectURL: revokeSpy }));
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(`${this.getAttribute("download")}|${this.href}`);
    });
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.handleExportCSV();
    });

    const csvCall = spy.mock.calls.find((c) => String(c[0]) === "/api/sales-billing/csv-download");
    expect(csvCall?.[1]).toMatchObject({ method: "GET", credentials: "include" });
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(downloads).toEqual([`billing_export_${todayJst()}.csv|blob:billing-dummy`]);
    expect(revokeSpy).toHaveBeenCalledWith("blob:billing-dummy");
    expect(result.current.message).toBe("📊 CSVファイルのダウンロードが完了しました");
  });

  it("CSV生成が失敗したらエラーを出し、ダウンロードはしない", async () => {
    stubFetch((url) => (url === "/api/sales-billing/csv-download" ? new Response("", { status: 500 }) : undefined));
    const createSpy = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createSpy, revokeObjectURL: vi.fn() }));
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.handleExportCSV();
    });

    expect(result.current.error).toBe("サーバー側でのCSV生成に失敗しました");
    expect(createSpy).not.toHaveBeenCalled();
  });

  // PERF-14: 件数超過(400)は、サーバーの案内文をそのまま表示する
  it("400 の応答は、サーバーの message を表示する", async () => {
    const message = "件数が多すぎます。条件を絞ってください(上限 10,000 行)";
    stubFetch((url) =>
      url === "/api/sales-billing/csv-download" ? new Response(JSON.stringify({ success: false, message }), { status: 400, headers: { "Content-Type": "application/json" } }) : undefined,
    );
    const createSpy = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createSpy, revokeObjectURL: vi.fn() }));
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.handleExportCSV();
    });

    expect(result.current.error).toBe(message);
    expect(createSpy).not.toHaveBeenCalled();
  });
});

describe("useBilling: CSVの取込", () => {
  it("既定の取込先へ FormData で POST し、成功メッセージを出して true を返す", async () => {
    const spy = stubFetch((url) => (url === "/api/sales-billing/bulk-register" ? jsonResponse({ message: "3件取り込みました" }) : undefined));
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));
    const file = new File(["a,b"], "billing.csv", { type: "text/csv" });

    let ok = false;
    await act(async () => {
      ok = await result.current.handleImportCSV(file);
    });

    expect(ok).toBe(true);
    const call = spy.mock.calls.find((c) => String(c[0]) === "/api/sales-billing/bulk-register");
    expect(call?.[1]?.method).toBe("POST");
    expect(call?.[1]?.body).toBeInstanceOf(FormData);
    expect((call?.[1]?.body as FormData).get("file")).toBeInstanceOf(File);
    expect(result.current.message).toBe("3件取り込みました");
    expect(result.current.isSubmitting).toBe(false);
  });

  it("取込先を指定すると、その URL へ送る", async () => {
    const spy = stubFetch((url) => (url === "/api/sales-billing/custom-import" ? jsonResponse({}) : undefined));
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.handleImportCSV(new File(["a"], "x.csv"), "/api/sales-billing/custom-import");
    });

    expect(urlsCalled(spy)).toContain("/api/sales-billing/custom-import");
    expect(result.current.message).toBe("CSVインポートが完了しました");
  });

  it("取込に失敗したらエラーを出し、false を返す", async () => {
    stubFetch((url) => (url === "/api/sales-billing/bulk-register" ? jsonResponse({ message: "列が不足しています" }, 400) : undefined));
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    let ok = true;
    await act(async () => {
      ok = await result.current.handleImportCSV(new File(["a"], "x.csv"));
    });

    expect(ok).toBe(false);
    expect(result.current.error).toBe("列が不足しています");
  });
});
