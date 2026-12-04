// TSK-019: useJournalBatchActions のテスト(検索の初期化・詳細の開閉・訂正フォームの初期値と送信内容・送信後の再取得)
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const mockApiFetch = vi.fn();
vi.mock("../../../_shared/hooks/use-api-fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

async function importHook() {
  const mod = await import("./useJournalBatchActions");
  return mod.useJournalBatchActions;
}

const DETAIL = {
  id: "B-1",
  chain: [
    {
      id: "B-1",
      description: "元の摘要",
      memo: "元のメモ",
      lines: [
        {
          id: "L-1",
          side: "DEBIT",
          accountCode: "1101",
          accountName: "売掛金",
          amount: 1000,
          taxCategoryCode: null,
        },
        {
          id: "L-2",
          side: "CREDIT",
          accountCode: "4101",
          accountName: "売上高",
          amount: 1000,
          taxCategoryCode: null,
        },
      ],
    },
  ],
};

function setup() {
  const syncBatches = vi.fn(async () => {});
  const setMessage = vi.fn();
  const setError = vi.fn();
  return { syncBatches, setMessage, setError };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("useJournalBatchActions(検索)", () => {
  it("表示時に初期条件で一覧を取り、勘定科目マスタを有効なものだけ取得する", async () => {
    mockApiFetch.mockResolvedValue([{ code: "1101", name: "売掛金" }]);
    const useJournalBatchActions = await importHook();
    const deps = setup();

    const { result } = renderHook(() => useJournalBatchActions(deps));

    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    expect(mockApiFetch).toHaveBeenCalledWith("/api/accounts?status=active");
    expect(deps.syncBatches).toHaveBeenCalledWith({
      sourceType: "",
      eventType: "",
      startDate: "",
      endDate: "",
      onlyOriginal: "",
    });
  });

  it("検索条件のクリアは初期値に戻す", async () => {
    mockApiFetch.mockResolvedValue([]);
    const useJournalBatchActions = await importHook();
    const deps = setup();

    const { result } = renderHook(() => useJournalBatchActions(deps));
    act(() => result.current.setFilters((prev) => ({ ...prev, eventType: "SALES" })));
    act(() => result.current.handleClearSearch());

    expect(result.current.filters.eventType).toBe("");
  });
});

describe("useJournalBatchActions(詳細)", () => {
  it("詳細を開くと取得して保持し、閉じると詳細と訂正状態を消す", async () => {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/accounts")) return [];
      return DETAIL;
    });
    const useJournalBatchActions = await importHook();
    const deps = setup();

    const { result } = renderHook(() => useJournalBatchActions(deps));
    await act(async () => {
      await result.current.handleOpenDetail("B-1");
    });
    expect(result.current.detail).toEqual(DETAIL);
    expect(result.current.detailLoading).toBe(false);

    act(() => result.current.handleCloseDetail());
    expect(result.current.detail).toBeNull();
    expect(result.current.isCorrecting).toBe(false);
  });

  it("詳細の取得に失敗するとエラーを設定する", async () => {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/accounts")) return [];
      throw new Error("詳細を取得できません");
    });
    const useJournalBatchActions = await importHook();
    const deps = setup();

    const { result } = renderHook(() => useJournalBatchActions(deps));
    await act(async () => {
      await result.current.handleOpenDetail("B-9");
    });

    expect(deps.setError).toHaveBeenCalledWith("詳細を取得できません");
    expect(result.current.detail).toBeNull();
  });
});

describe("useJournalBatchActions(訂正フォーム)", () => {
  async function openWithDetail() {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/accounts")) return [];
      return DETAIL;
    });
    const useJournalBatchActions = await importHook();
    const deps = setup();
    const hook = renderHook(() => useJournalBatchActions(deps));
    await act(async () => {
      await hook.result.current.handleOpenDetail("B-1");
    });
    return { ...hook, deps };
  }

  it("訂正を始めると現在の摘要・メモ・行を初期値として持つ", async () => {
    const { result } = await openWithDetail();

    act(() => result.current.handleStartCorrecting());

    expect(result.current.isCorrecting).toBe(true);
    expect(result.current.correctDescription).toBe("元の摘要");
    expect(result.current.correctMemo).toBe("元のメモ");
    expect(result.current.correctLines).toEqual([
      {
        lineId: "L-1",
        side: "DEBIT",
        originalAccountCode: "1101",
        originalAccountName: "売掛金",
        amount: 1000,
        taxCategoryCode: null,
        accountCode: "1101",
      },
      expect.objectContaining({ lineId: "L-2", accountCode: "4101" }),
    ]);
  });

  it("行の科目変更は対象行の accountCode だけを変える", async () => {
    const { result } = await openWithDetail();
    act(() => result.current.handleStartCorrecting());

    act(() => result.current.handleCorrectLineAccountChange("L-1", "1102"));

    expect(result.current.correctLines[0].accountCode).toBe("1102");
    expect(result.current.correctLines[0].originalAccountCode).toBe("1101");
    expect(result.current.correctLines[1].accountCode).toBe("4101");
  });

  it("訂正を取り消すと編集中の状態を閉じる", async () => {
    const { result } = await openWithDetail();
    act(() => result.current.handleStartCorrecting());

    act(() => result.current.handleCancelCorrecting());

    expect(result.current.isCorrecting).toBe(false);
  });

  it("送信は現在の連鎖末尾のバッチに対して行い、成功後に詳細と一覧を再取得する", async () => {
    const { result, deps } = await openWithDetail();
    act(() => result.current.handleStartCorrecting());
    act(() => result.current.handleCorrectLineAccountChange("L-1", "1102"));
    mockApiFetch.mockResolvedValueOnce({ message: "訂正しました" });

    let ok = false;
    await act(async () => {
      ok = await result.current.handleSubmitCorrection();
    });

    expect(ok).toBe(true);
    const postCall = mockApiFetch.mock.calls.find((c) => String(c[0]).endsWith("/correct"));
    expect(postCall?.[0]).toBe("/api/journal-batches/B-1/correct");
    expect(postCall?.[1]).toMatchObject({
      method: "POST",
      json: {
        description: "元の摘要",
        memo: "元のメモ",
        lines: [
          { lineId: "L-1", accountCode: "1102" },
          { lineId: "L-2", accountCode: "4101" },
        ],
      },
    });
    expect(deps.setMessage).toHaveBeenCalledWith("訂正しました");
    expect(result.current.isCorrecting).toBe(false);
    expect(deps.syncBatches).toHaveBeenCalled();
  });

  it("送信に失敗すると false を返し、エラーを設定して編集中のままにする", async () => {
    const { result, deps } = await openWithDetail();
    act(() => result.current.handleStartCorrecting());
    mockApiFetch.mockRejectedValueOnce(new Error("貸借が一致しません"));

    let ok = true;
    await act(async () => {
      ok = await result.current.handleSubmitCorrection();
    });

    expect(ok).toBe(false);
    expect(deps.setError).toHaveBeenCalledWith("貸借が一致しません");
    expect(result.current.isCorrecting).toBe(true);
  });
});
