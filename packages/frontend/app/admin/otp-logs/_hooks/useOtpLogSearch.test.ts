// TSK-019: useOtpLogSearch のテスト(取引先・倉庫の初期取得、検索/クリア、CSVダウンロードの条件付与と0件時の抑止を確かめる)
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useOtpLogSearch } from "./useOtpLogSearch";

const mockPaginated = vi.hoisted(() => ({
  refetch: vi.fn(),
  reset: vi.fn(),
  setSort: vi.fn(),
  setPage: vi.fn(),
  setLimit: vi.fn(),
  total: 0,
  calls: [] as unknown[][],
}));
const mockDownload = vi.hoisted(() => vi.fn<(url: string) => Promise<void>>(async () => {}));

vi.mock("../../../_shared/hooks/use-pagination-setting", () => ({
  usePaginationSetting: () => ({ paginationEnabled: true }),
}));

vi.mock("../../../_shared/hooks/use-paginated-list", () => ({
  usePaginatedList: (...args: unknown[]) => {
    mockPaginated.calls.push(args);
    return {
      items: [],
      page: 1,
      setPage: mockPaginated.setPage,
      limit: 20,
      setLimit: mockPaginated.setLimit,
      total: mockPaginated.total,
      totalPages: 1,
      loading: false,
      refetch: mockPaginated.refetch,
      reset: mockPaginated.reset,
      sortBy: null,
      sortDirection: "asc",
      sortKeys: [],
      setSort: mockPaginated.setSort,
    };
  },
}));

vi.mock("../../../_shared/hooks/use-csv-download", () => ({
  useCsvDownload: () => ({ download: mockDownload, downloading: false }),
}));

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  mockPaginated.calls = [];
  mockPaginated.total = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("/api/partners")) return jsonResponse([{ id: "P-1", name: "取引先A" }]);
      if (url.startsWith("/api/warehouses")) return jsonResponse([{ id: "W-1", name: "第一倉庫" }]);
      return jsonResponse([]);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("useOtpLogSearch", () => {
  it("取引先・倉庫を全件(status=all)で取得する", async () => {
    const { result } = renderHook(() => useOtpLogSearch());

    await waitFor(() => expect(result.current.partners).toHaveLength(1));
    expect(result.current.warehouses).toEqual([{ id: "W-1", name: "第一倉庫" }]);
    expect(fetch).toHaveBeenCalledWith("/api/partners?status=all", expect.anything());
    expect(fetch).toHaveBeenCalledWith("/api/warehouses?status=all", expect.anything());
  });

  it("画面を開いた直後は自動検索せず、検索条件をリストの本体に渡す", () => {
    const { result } = renderHook(() => useOtpLogSearch());
    act(() => {
      result.current.setEmail("a@example.com");
      result.current.setDocumentType("sales_quote");
    });

    const [path, options] = mockPaginated.calls.at(-1) as [string, Record<string, unknown>];
    expect(path).toBe("/api/otp-logs/search");
    expect(options.autoFetch).toBe(false);
    expect(options.method).toBe("POST");
    expect(options.body).toMatchObject({ email: "a@example.com", documentType: "sales_quote" });
  });

  it("handleSearchはイベントを既定動作を止めてrefetchを呼ぶ", () => {
    const { result } = renderHook(() => useOtpLogSearch());
    const preventDefault = vi.fn();
    act(() => result.current.handleSearch({ preventDefault } as unknown as React.SyntheticEvent));
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(mockPaginated.refetch).toHaveBeenCalledTimes(1);
  });

  it("handleClearFieldsは全条件を空にしてリストをresetする", () => {
    const { result } = renderHook(() => useOtpLogSearch());
    act(() => {
      result.current.setStartDate("2026-01-01T00:00");
      result.current.setSubject("件名");
      result.current.setWarehouseId("W-1");
    });

    act(() => result.current.handleClearFields());

    expect(result.current.startDate).toBe("");
    expect(result.current.subject).toBe("");
    expect(result.current.warehouseId).toBe("");
    expect(mockPaginated.reset).toHaveBeenCalledTimes(1);
  });

  it("CSVダウンロードは件数0の場合は実行しない", async () => {
    mockPaginated.total = 0;
    const { result } = renderHook(() => useOtpLogSearch());
    await act(async () => {
      await result.current.handleDownloadCsvFile();
    });
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it("CSVダウンロードは現在の検索条件をクエリにしてダウンロードする", async () => {
    mockPaginated.total = 3;
    const { result } = renderHook(() => useOtpLogSearch());
    act(() => {
      result.current.setEmail("a@example.com");
      result.current.setPartnerId("P-1");
    });

    await act(async () => {
      await result.current.handleDownloadCsvFile();
    });

    expect(mockDownload).toHaveBeenCalledTimes(1);
    const url = mockDownload.mock.calls[0][0] as string;
    expect(url.startsWith("/api/otp-logs/csv-download?")).toBe(true);
    const params = new URL(url, "http://localhost").searchParams;
    expect(params.get("email")).toBe("a@example.com");
    expect(params.get("partnerId")).toBe("P-1");
  });
});
