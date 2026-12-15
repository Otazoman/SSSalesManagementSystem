// PERF-14 フェーズ2: 一覧の CSV 出力(8 画面)は、一覧で適用中の検索条件を CSV の URL に付ける。
// ページ・件数・並び順は付けない。条件が無ければ従来どおりの素のパス。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { csvDownloadUrl } from "../api/csv-download-url";
import { useOrders } from "../../sales/orders/_hooks/useOrders";
import { useQuotes } from "../../sales/quotes/_hooks/useQuotes";
import { useSalesInvoices } from "../../sales/invoices/_hooks/useSalesInvoices";
import { useBilling } from "../../sales/billing/_hooks/useBilling";
import { usePurchaseOrderList } from "../../purchase/orders/_hooks/usePurchaseOrderList";
import { usePurchaseOrderCsv } from "../../purchase/orders/_hooks/usePurchaseOrderCsv";
import { usePurchaseRequisitionList } from "../../purchase/requisitions/_hooks/usePurchaseRequisitionList";
import { usePurchaseRequisitionCsv } from "../../purchase/requisitions/_hooks/usePurchaseRequisitionCsv";
import { usePurchaseRecognitions } from "../../purchase/receipts/_hooks/usePurchaseRecognitions";
import { usePayment } from "../../purchase/payment/_hooks/usePayment";
import { SwrTestWrapper } from "../data/swr-test-wrapper";

const { mockPermission } = vi.hoisted(() => ({
  mockPermission: { user: { id: "LOGIN-USER-1" } as { id: string } | null },
}));
vi.mock("../app/permission-context", () => ({
  usePermissionContext: () => ({ user: mockPermission.user }),
}));

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** 一覧などの読み込みは空の配列を返し、CSV は中身のある応答を返す */
function stubFetch() {
  const spy = vi.fn<FetchMock>(async (input) => {
    const url = String(input);
    if (url.includes("csv-download")) return new Response(new Blob(["a,b"]), { status: 200 });
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

/** 呼ばれた CSV の URL(最初の 1 回)。クエリは URL で解釈できる形にする */
function csvCallOf(spy: ReturnType<typeof stubFetch>): string {
  const url = spy.mock.calls.map((c) => String(c[0])).find((u) => u.includes("csv-download"));
  if (url === undefined) throw new Error("CSV の URL が呼ばれていない");
  return url;
}

function paramsOf(url: string): URLSearchParams {
  return new URL(url, "http://localhost").searchParams;
}

/** 一覧の page / limit / sortBy が CSV の URL に付いていないこと */
function expectNoListOnlyParams(url: string) {
  const params = paramsOf(url);
  expect(params.has("page")).toBe(false);
  expect(params.has("limit")).toBe(false);
  expect(params.has("sortBy")).toBe(false);
  expect(params.has("sortOrder")).toBe(false);
}

beforeEach(() => {
  mockPermission.user = { id: "LOGIN-USER-1" };
  vi.spyOn(console, "error").mockImplementation(() => {});
  // CSV の保存(Blob の URL)は jsdom で扱えないため、ダミーにする
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:csv-dummy"), revokeObjectURL: vi.fn() }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("csvDownloadUrl", () => {
  it("一覧の URL からクエリだけを付ける", () => {
    expect(csvDownloadUrl("/api/x/csv-download", "/api/x?partnerId=P-1&status=DRAFT")).toBe(
      "/api/x/csv-download?partnerId=P-1&status=DRAFT",
    );
  });

  it("クエリが空なら素のパスだけを返す", () => {
    expect(csvDownloadUrl("/api/x/csv-download", "/api/x?")).toBe("/api/x/csv-download");
    expect(csvDownloadUrl("/api/x/csv-download", "/api/x")).toBe("/api/x/csv-download");
  });
});

describe("PERF-14: 受注の CSV は適用中の検索条件で絞る", () => {
  it("条件を適用すると、その条件を CSV の URL に付け、page・limit・並び順は付けない", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useOrders({ canRead: true, permsLoading: false }));

    await act(async () => {
      result.current.setSort("title");
      await result.current.syncOrders({ partnerId: "P-1", status: "APPROVED", keyword: "SO-" }, { page: 2, limit: 10 });
    });
    await act(async () => {
      await result.current.handleExportCSV();
    });

    const url = csvCallOf(spy);
    const params = paramsOf(url);
    expect(url.startsWith("/api/sales-orders/csv-download?")).toBe(true);
    expect(params.get("partnerId")).toBe("P-1");
    expect(params.get("status")).toBe("APPROVED");
    expect(params.get("keyword")).toBe("SO-");
    expectNoListOnlyParams(url);
  });

  it("条件が無い(すべて)なら、従来どおり素のパス", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useOrders({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.syncOrders({ partnerId: "", status: "all" });
    });
    await act(async () => {
      await result.current.handleExportCSV();
    });

    expect(csvCallOf(spy)).toBe("/api/sales-orders/csv-download");
  });
});

describe("PERF-14: 見積・売上・請求の CSV は適用中の検索条件で絞る", () => {
  it("見積: 取引先・状態を付ける", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useQuotes({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.syncQuotes({ partnerId: "P-2", status: "DRAFT" });
    });
    await act(async () => {
      await result.current.handleExportCSV();
    });

    const url = csvCallOf(spy);
    expect(url.startsWith("/api/quotes/csv-download?")).toBe(true);
    expect(paramsOf(url).get("partnerId")).toBe("P-2");
    expect(paramsOf(url).get("status")).toBe("DRAFT");
    expectNoListOnlyParams(url);
  });

  it("見積: 条件が無ければ素のパス", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useQuotes({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.handleExportCSV();
    });

    expect(csvCallOf(spy)).toBe("/api/quotes/csv-download");
  });

  it("売上: 取引先を付ける", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useSalesInvoices({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.syncInvoices({ partnerId: "P-3", billable: "true" });
    });
    await act(async () => {
      await result.current.handleExportCSV();
    });

    const url = csvCallOf(spy);
    expect(url.startsWith("/api/sales-invoices/csv-download?")).toBe(true);
    expect(paramsOf(url).get("partnerId")).toBe("P-3");
    expect(paramsOf(url).get("billable")).toBe("true");
    expectNoListOnlyParams(url);
  });

  it("請求: 取引先を付ける", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => useBilling({ canRead: true, permsLoading: false }));

    await act(async () => {
      await result.current.syncBillings({ partnerId: "P-4" });
    });
    await act(async () => {
      await result.current.handleExportCSV();
    });

    const url = csvCallOf(spy);
    expect(url.startsWith("/api/sales-billing/csv-download?")).toBe(true);
    expect(paramsOf(url).get("partnerId")).toBe("P-4");
    expectNoListOnlyParams(url);
  });
});

describe("PERF-14: 発注・購買申請・仕入・支払の CSV は適用中の検索条件で絞る", () => {
  it("発注: 状態と検索条件を付け、ページ・件数・並び順は付けない", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => {
      const list = usePurchaseOrderList({ canRead: true, setError: vi.fn() });
      const csv = usePurchaseOrderCsv({
        confirm: vi.fn(),
        form: { setMessage: vi.fn(), setError: vi.fn(), setIsSubmitting: vi.fn() } as never,
        list,
      });
      return { list, csv };
    }, { wrapper: SwrTestWrapper });

    await act(async () => {
      result.current.list.setSort("orderDate");
      await result.current.list.syncOrders("DRAFT", { partnerId: "P-5" }, { page: 3, limit: 20 });
    });
    await act(async () => {
      await result.current.csv.handleDownloadCsv();
    });

    const url = csvCallOf(spy);
    expect(url.startsWith("/api/purchase-orders/csv-download?")).toBe(true);
    expect(paramsOf(url).get("status")).toBe("DRAFT");
    expect(paramsOf(url).get("partnerId")).toBe("P-5");
    expectNoListOnlyParams(url);
  });

  it("発注: 条件が無ければ素のパス", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => {
      const list = usePurchaseOrderList({ canRead: true, setError: vi.fn() });
      const csv = usePurchaseOrderCsv({
        confirm: vi.fn(),
        form: { setMessage: vi.fn(), setError: vi.fn(), setIsSubmitting: vi.fn() } as never,
        list,
      });
      return { list, csv };
    }, { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.csv.handleDownloadCsv();
    });

    expect(csvCallOf(spy)).toBe("/api/purchase-orders/csv-download");
  });

  it("購買申請: 状態を付ける", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => {
      const list = usePurchaseRequisitionList({ canRead: true, permsLoading: false });
      const csv = usePurchaseRequisitionCsv({
        confirm: vi.fn(),
        list,
        setMessage: vi.fn(),
        setError: vi.fn(),
        setIsSubmitting: vi.fn(),
      });
      return { list, csv };
    }, { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.list.syncRequisitions("SUBMITTED", {});
    });
    await act(async () => {
      await result.current.csv.handleDownloadCsv();
    });

    const url = csvCallOf(spy);
    expect(url).toBe("/api/purchase-requisitions/csv-download?status=SUBMITTED");
    expectNoListOnlyParams(url);
  });

  it("仕入: 検索条件を付ける", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), {
      wrapper: SwrTestWrapper,
    });

    await act(async () => {
      await result.current.syncRecognitions({ partnerId: "P-6" });
    });
    await act(async () => {
      await result.current.handleExportCSV();
    });

    const url = csvCallOf(spy);
    expect(url.startsWith("/api/purchase-recognitions/csv-download?")).toBe(true);
    expect(paramsOf(url).get("partnerId")).toBe("P-6");
    expectNoListOnlyParams(url);
  });

  it("支払: 検索条件を付ける。条件が無ければ素のパス", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => usePayment({ canRead: true, permsLoading: false }), {
      wrapper: SwrTestWrapper,
    });

    await act(async () => {
      await result.current.handleExportCSV();
    });
    expect(csvCallOf(spy)).toBe("/api/purchase-payments/csv-download");

    spy.mockClear();
    await act(async () => {
      await result.current.syncPayments({ partnerId: "P-7" });
    });
    await act(async () => {
      await result.current.handleExportCSV();
    });
    const url = csvCallOf(spy);
    expect(url.startsWith("/api/purchase-payments/csv-download?")).toBe(true);
    expect(paramsOf(url).get("partnerId")).toBe("P-7");
    expectNoListOnlyParams(url);
  });
});
