// TSK-019: useProgress のテスト(取得条件の組み立て・続き読込・検索の確定/クリア・担当者割当・選択肢の絞り込み)
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act } from "@testing-library/react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";

const renderHook: typeof rtlRenderHook = (callback, options) => rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

const mockApiFetch = vi.fn();
vi.mock("../../_shared/hooks/use-api-fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

vi.mock("../../_shared/hooks/use-csv-download", () => ({
  useCsvDownload: () => ({ download: vi.fn(), downloading: false }),
}));

async function importHook() {
  const mod = await import("./useProgress");
  return mod.useProgress;
}

function page(items: unknown[], nextOffset: number | null = null) {
  return { items, total: items.length, nextOffset };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("useProgress(取得条件)", () => {
  it("enabledがfalseの間は取得しない", async () => {
    const useProgress = await importHook();

    renderHook(() => useProgress(false));

    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("既定は進行中のみ(state=in_progress)・ページ指定なしで取得し、pageSizeに defaultLimit を使う", async () => {
    mockApiFetch.mockResolvedValue(page([{ id: "R-1" }]));
    const useProgress = await importHook();

    const { result } = renderHook(() => useProgress(true, { defaultLimit: 10 }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    const url = String(mockApiFetch.mock.calls[0][0]);
    expect(url).toContain("state=in_progress");
    expect(url).toContain("pageSize=10");
    expect(url).not.toContain("page=");
    expect(result.current.rows).toEqual([{ id: "R-1" }]);
    expect(result.current.hasMore).toBe(false);
  });

  it("fixedEmployeeNumberを指定すると担当者(personEmployeeNumber)を固定で付ける", async () => {
    mockApiFetch.mockResolvedValue(page([]));
    const useProgress = await importHook();

    const { result } = renderHook(() => useProgress(true, { fixedEmployeeNumber: "EMP001" }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(String(mockApiFetch.mock.calls[0][0])).toContain("personEmployeeNumber=EMP001");
  });

  it("完了分も表示に切り替えると state=all になり、ページ番号を付けて取得し直す", async () => {
    mockApiFetch.mockResolvedValue(page([]));
    const useProgress = await importHook();

    const { result } = renderHook(() => useProgress(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.changeShowCompleted(true);
    });

    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    const url = String(mockApiFetch.mock.calls[1][0]);
    expect(url).toContain("state=all");
    expect(url).toContain("page=1");
    expect(result.current.showCompleted).toBe(true);
  });

  it("検索ボタンを押すまで入力値は検索に反映されず、押すと前後の空白を除いて反映する", async () => {
    mockApiFetch.mockResolvedValue(page([]));
    const useProgress = await importHook();

    const { result } = renderHook(() => useProgress(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.changeDraft("keyword", "  見積  ");
    });
    expect(mockApiFetch).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleSearch();
    });

    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    expect(String(mockApiFetch.mock.calls[1][0])).toContain("keyword=%E8%A6%8B%E7%A9%8D");
  });

  it("handleClearで入力と検索条件を空に戻す", async () => {
    mockApiFetch.mockResolvedValue(page([]));
    const useProgress = await importHook();

    const { result } = renderHook(() => useProgress(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.changeDraft("partnerName", "取引先A");
      result.current.handleSearch();
    });
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));

    act(() => {
      result.current.handleClear();
    });

    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(3));
    expect(String(mockApiFetch.mock.calls[2][0])).not.toContain("partnerName");
    expect(result.current.draft.partnerName).toBe("");
  });

  it("totalPagesは件数と表示件数から求め、0件でも1ページ目を返す", async () => {
    mockApiFetch.mockResolvedValue({ items: [], total: 0, nextOffset: null });
    const useProgress = await importHook();

    const { result } = renderHook(() => useProgress(true, { defaultLimit: 10 }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.totalPages).toBe(1);
  });
});

describe("useProgress(続き読込)", () => {
  it("nextOffsetがあるとhasMoreはtrueで、loadMoreは offset 付きで取得して末尾に追加する", async () => {
    mockApiFetch
      .mockResolvedValueOnce(page([{ id: "R-1" }], 30))
      .mockResolvedValueOnce(page([{ id: "R-2" }], null));
    const useProgress = await importHook();

    const { result } = renderHook(() => useProgress(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.hasMore).toBe(true);

    await act(async () => {
      await result.current.loadMore();
    });

    const url = String(mockApiFetch.mock.calls[1][0]);
    expect(url).toContain("offset=30");
    expect(result.current.rows.map((r) => (r as unknown as { id: string }).id)).toEqual(["R-1", "R-2"]);
    expect(result.current.hasMore).toBe(false);
  });
});

describe("useProgress(担当者割当・エラー)", () => {
  it("assignはPUTで割当を送り、成功後に一覧を再取得する", async () => {
    mockApiFetch.mockResolvedValue(page([]));
    const useProgress = await importHook();

    const { result } = renderHook(() => useProgress(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.assign("sales_order", "SO-1", "billing", "EMP002");
    });

    const [assignUrl, assignOptions] = mockApiFetch.mock.calls[1];
    expect(assignUrl).toBe("/api/progress/case-assignment");
    expect(assignOptions).toMatchObject({
      method: "PUT",
      json: { rootKind: "sales_order", rootId: "SO-1", stageKey: "billing", employeeNumber: "EMP002" },
    });
    expect(mockApiFetch).toHaveBeenCalledTimes(3);
  });

  it("取得に失敗するとerrorに入り、loadingは解除される", async () => {
    mockApiFetch.mockRejectedValue(new Error("サーバーエラー"));
    const useProgress = await importHook();

    const { result } = renderHook(() => useProgress(true));

    await waitFor(() => expect(result.current.error).toBe("サーバーエラー"));
    expect(result.current.loading).toBe(false);
  });
});

describe("useProgress(社員の全件は読まない・PERF-15)", () => {
  it("一覧の取得で /api/users は読まない(担当者は候補検索と by-ids で読む)", async () => {
    mockApiFetch.mockResolvedValue(page([]));
    const useProgress = await importHook();

    renderHook(() => useProgress(true));

    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    expect(mockApiFetch.mock.calls.some((c) => String(c[0]).startsWith("/api/users"))).toBe(false);
  });
});
