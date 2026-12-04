// TSK-019: useSalesInvoices のテスト(売上一覧の検索条件・ページング・並び順・CSV出力/取込・承認申請/削除・マスタ取得)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook as rtlRenderHook, act, waitFor } from "@testing-library/react";
import { useSalesInvoices } from "./useSalesInvoices";
import { todayJst } from "shared/date/jst-date";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

const renderHook: typeof rtlRenderHook = (callback, options) => rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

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

describe("useSalesInvoices: 一括メール送信の操作者", () => {
  it("操作者にはログイン中のユーザーIDを送る(固定文字列 CURRENT_USER は送らない)", async () => {
    mockPermission.user = { id: "LOGIN-USER-1" };
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse({ message: "ok" }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useSalesInvoices({ canRead: false, permsLoading: false }));

    await act(async () => {
      await result.current.handleBulkMailSend(["INV-1"]);
    });

    const call = fetchSpy.mock.calls.find((c) => String(c[0]) === "/api/sales-invoices/bulk-send-email");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ invoiceIds: ["INV-1"], fallbackOperatorId: "LOGIN-USER-1" });
  });

  it("ログイン情報がまだ読み込めていないときは fallbackOperatorId を送らない", async () => {
    mockPermission.user = null;
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse({ message: "ok" }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useSalesInvoices({ canRead: false, permsLoading: false }));

    await act(async () => {
      await result.current.handleBulkMailSend(["INV-1"]);
    });

    const call = fetchSpy.mock.calls.find((c) => String(c[0]) === "/api/sales-invoices/bulk-send-email");
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body).toEqual({ invoiceIds: ["INV-1"] });
    expect(body).not.toHaveProperty("fallbackOperatorId");
    mockPermission.user = { id: "LOGIN-USER-1" };
  });
});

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

function stubFetch(handler?: (url: string, init?: RequestInit) => Response | undefined) {
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const res = handler?.(url, init);
    if (res) return res;
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

function urlsCalled(spy: ReturnType<typeof vi.fn>) {
  return spy.mock.calls.map((c) => String(c[0]));
}

function lastListParams(spy: ReturnType<typeof vi.fn>) {
  const listUrl = urlsCalled(spy).filter((u) => u.startsWith("/api/sales-invoices?")).at(-1) as string;
  return new URL(listUrl, "http://localhost").searchParams;
}

beforeEach(() => {
  paginationState.enabled = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useSalesInvoices: マスタの取得", () => {
  it("閲覧権限があれば取引先・品目・ユーザー・単位・税区分・勘定科目・プロジェクトを取得する", async () => {
    const spy = stubFetch();

    renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    await waitFor(() => expect(urlsCalled(spy)).toContain("/api/projects?status=active"));
    const urls = urlsCalled(spy);
    expect(urls).toContain("/api/partners?type=CUSTOMER");
    expect(urls).toContain("/api/partners?type=BOTH");
    expect(urls).toContain("/api/products");
    expect(urls).toContain("/api/users");
    expect(urls).toContain("/api/units");
    expect(urls).toContain("/api/accounts");
  });

  it("閲覧権限が無いときはマスタも一覧も取りに行かない", async () => {
    const spy = stubFetch();

    const { result } = renderHook(() => useSalesInvoices({ canRead: false, permsLoading: false }));
    await act(async () => {
      await result.current.syncInvoices({ keyword: "A" });
    });

    expect(spy).not.toHaveBeenCalled();
  });

  it("品目の標準販売単価(standardSalesPrice)を price として持たせる", async () => {
    stubFetch((url) =>
      url === "/api/products" ? jsonResponse([{ id: "PROD-1", name: "品目A", standardSalesPrice: 800 }]) : undefined,
    );

    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    await waitFor(() => expect(result.current.products).toHaveLength(1));
    expect(result.current.products[0].price).toBe(800);
  });
});

describe("useSalesInvoices: 一覧の検索・ページング", () => {
  it("空欄と all の条件は外し、ページとページ件数を付けて /api/sales-invoices を呼ぶ", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.syncInvoices({ customerId: "CUST-1", status: "all", keyword: "" });
    });

    const params = lastListParams(spy);
    expect(params.get("customerId")).toBe("CUST-1");
    expect(params.has("status")).toBe(false);
    expect(params.has("keyword")).toBe(false);
    expect(params.get("page")).toBe("1");
    expect(params.get("limit")).toBe("50");
  });

  it("ページングが無効の会社では page / limit を付けない", async () => {
    paginationState.enabled = false;
    const spy = stubFetch();
    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.syncInvoices({ keyword: "A" });
    });

    expect(urlsCalled(spy)).toContain("/api/sales-invoices?keyword=A");
  });

  it("ページ形式の応答は件数とページ数を反映し、setPage / setLimit の動きを確かめる", async () => {
    const spy = stubFetch((url) =>
      url.startsWith("/api/sales-invoices?")
        ? jsonResponse({ data: [{ id: "INV-1" }, { id: "INV-2" }], pagination: { total: 120, totalPages: 3 } })
        : undefined,
    );
    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.syncInvoices({ keyword: "A" });
    });
    expect(result.current.invoices).toHaveLength(2);
    expect(result.current.total).toBe(120);
    expect(result.current.totalPages).toBe(3);

    await act(async () => {
      result.current.setPage(2);
    });
    await waitFor(() => expect(result.current.page).toBe(2));
    expect(lastListParams(spy).get("page")).toBe("2");
    expect(lastListParams(spy).get("keyword")).toBe("A");

    await act(async () => {
      result.current.setLimit(20);
    });
    await waitFor(() => expect(result.current.limit).toBe(20));
    expect(result.current.page).toBe(1);
    expect(lastListParams(spy).get("limit")).toBe("20");
    expect(lastListParams(spy).get("page")).toBe("1");
  });

  it("並び順は同じ列の再指定で向きを反転し、sortBy / sortOrder に載せる", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    act(() => result.current.setSort("invoiceDate"));
    act(() => result.current.setSort("invoiceDate"));
    await act(async () => {
      await result.current.syncInvoices({});
    });

    expect(lastListParams(spy).get("sortBy")).toBe("invoiceDate");
    expect(lastListParams(spy).get("sortOrder")).toBe("desc");
  });
});

describe("useSalesInvoices: CSVのダウンロード", () => {
  it("/api/sales-invoices/csv-download を取得し、今日の日付入りのファイル名で保存する", async () => {
    const spy = stubFetch((url) =>
      url === "/api/sales-invoices/csv-download" ? new Response(new Blob(["a,b"]), { status: 200 }) : undefined,
    );
    const createSpy = vi.fn(() => "blob:invoice-dummy");
    const revokeSpy = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createSpy, revokeObjectURL: revokeSpy }));
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(`${this.getAttribute("download")}|${this.href}`);
    });
    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.handleExportCSV();
    });

    expect(spy.mock.calls.some((c) => String(c[0]) === "/api/sales-invoices/csv-download")).toBe(true);
    expect(downloads).toEqual([`sales_invoices_export_${todayJst()}.csv|blob:invoice-dummy`]);
    expect(revokeSpy).toHaveBeenCalledWith("blob:invoice-dummy");
    expect(result.current.message).toBe("📊 CSVファイルのダウンロードが完了しました");
  });

  it("CSV生成が失敗したらエラーを出す", async () => {
    stubFetch((url) => (url === "/api/sales-invoices/csv-download" ? new Response("", { status: 500 }) : undefined));
    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.handleExportCSV();
    });

    expect(result.current.error).toBe("サーバー側でのCSV生成に失敗しました");
  });
});

describe("useSalesInvoices: CSVの取込・削除依頼・承認申請", () => {
  it("CSVを /api/sales-invoices/bulk-register へ FormData で送り、成功メッセージを出す", async () => {
    const spy = stubFetch((url) =>
      url === "/api/sales-invoices/bulk-register" ? jsonResponse({ message: "5件取り込みました" }) : undefined,
    );
    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    let ok = false;
    await act(async () => {
      ok = await result.current.handleImportCSV(new File(["a,b"], "invoices.csv"));
    });

    expect(ok).toBe(true);
    const call = spy.mock.calls.find((c) => String(c[0]) === "/api/sales-invoices/bulk-register");
    expect(call?.[1]?.body).toBeInstanceOf(FormData);
    expect(result.current.message).toBe("5件取り込みました");
  });

  it("削除依頼は request-deletion に POST し、失敗時はエラーを出して false を返す", async () => {
    stubFetch((url) =>
      url === "/api/sales-invoices/INV-1/request-deletion" ? jsonResponse({ message: "削除を依頼しました" }) : undefined,
    );
    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    let ok = false;
    await act(async () => {
      ok = await result.current.handleDeleteInvoice("INV-1");
    });
    expect(ok).toBe(true);
    expect(result.current.message).toBe("削除を依頼しました");

    stubFetch((url) =>
      url === "/api/sales-invoices/INV-2/request-deletion" ? jsonResponse({ message: "権限がありません" }, 403) : undefined,
    );
    await act(async () => {
      ok = await result.current.handleDeleteInvoice("INV-2");
    });
    expect(ok).toBe(false);
    expect(result.current.error).toBe("権限がありません");
  });

  it("承認申請は申請者の部署IDが無いとき null を送る", async () => {
    const spy = stubFetch((url) =>
      url === "/api/sales-invoices/INV-1/submit-for-approval" ? jsonResponse({ message: "承認を申請しました" }) : undefined,
    );
    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.handleSubmitForApproval("INV-1");
    });

    const call = spy.mock.calls.find((c) => String(c[0]) === "/api/sales-invoices/INV-1/submit-for-approval");
    expect(call?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ applicantDepartmentSurrogateId: null });
    expect(result.current.message).toBe("承認を申請しました");
  });
});
