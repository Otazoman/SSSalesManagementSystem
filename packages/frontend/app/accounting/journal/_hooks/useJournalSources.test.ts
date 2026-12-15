// TSK-019: useJournalSources のテスト(種別ごとの伝票一覧・選択と合計・仕訳の確認プレビュー・順次作成の結果集計)
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

const renderHook: typeof rtlRenderHook = (callback, options) => rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

const mockApiFetch = vi.fn();
vi.mock("../../../_shared/hooks/use-api-fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

async function importHook() {
  const mod = await import("./useJournalSources");
  return mod.useJournalSources;
}

const ROWS = [
  { sourceRefId: "SI-1", amount: 1000, targetName: "売上1" },
  { sourceRefId: "SI-2", amount: 2500, targetName: "売上2" },
];

function routeFetch(overrides: Record<string, unknown> = {}) {
  mockApiFetch.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/partners")) return [{ id: "P-1", name: "取引先A" }];
    if (url.startsWith("/api/journal-sources?")) return ROWS;
    if (url.startsWith("/api/journal-sources/preview")) return { pairs: [{ debitAccountCode: "1101" }] };
    if (url.startsWith("/api/journal-sources/post")) return { success: true, message: "作成しました" };
    return overrides[url] ?? [];
  });
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("useJournalSources(一覧)", () => {
  it("enabledがfalseの間は何も取得しない", async () => {
    const useJournalSources = await importHook();

    renderHook(() => useJournalSources(false));

    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("既定の種別は売上で、その種別の未転記伝票を取得する", async () => {
    routeFetch();
    const useJournalSources = await importHook();

    const { result } = renderHook(() => useJournalSources(true));

    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    expect(result.current.kind).toBe("sales_invoice");
    const listCall = mockApiFetch.mock.calls.find((c) => String(c[0]).startsWith("/api/journal-sources?"));
    expect(String(listCall?.[0])).toContain("kind=sales_invoice");
    expect(result.current.partners).toEqual([{ id: "P-1", name: "取引先A" }]);
  });

  it("種別を変えると選択と結果を消して、新しい種別で読み直す", async () => {
    routeFetch();
    const useJournalSources = await importHook();

    const { result } = renderHook(() => useJournalSources(true));
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    act(() => result.current.toggle(pickRow(result.current.rows, "SI-1")));

    act(() => result.current.changeKind("purchase_recognition"));

    await waitFor(() =>
      expect(
        mockApiFetch.mock.calls.some((c) => String(c[0]).includes("kind=purchase_recognition")),
      ).toBe(true),
    );
    await waitFor(() => expect(result.current.selected.size).toBe(0));
    expect(result.current.results).toEqual([]);
  });

  it("取得に失敗すると一覧を空にしてエラーを出す", async () => {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/journal-sources?")) throw new Error("伝票が取得できません");
      return [];
    });
    const useJournalSources = await importHook();

    const { result } = renderHook(() => useJournalSources(true));

    await waitFor(() => expect(result.current.error).toBe("伝票が取得できません"));
    expect(result.current.rows).toEqual([]);
    expect(result.current.loading).toBe(false);
  });
});

function pickRow<T extends { sourceRefId: string }>(rows: T[], id: string): T {
  const row = rows.find((r) => r.sourceRefId === id);
  if (!row) throw new Error(`row ${id} not found`);
  return row;
}

describe("useJournalSources(選択と合計)", () => {
  it("toggleで選択・解除し、選択行の金額合計を求める", async () => {
    routeFetch();
    const useJournalSources = await importHook();

    const { result } = renderHook(() => useJournalSources(true));
    await waitFor(() => expect(result.current.rows).toHaveLength(2));

    act(() => result.current.toggle(pickRow(result.current.rows, "SI-1")));
    act(() => result.current.toggle(pickRow(result.current.rows, "SI-2")));
    expect(result.current.selectedTotal).toBe(3500);

    act(() => result.current.toggle(pickRow(result.current.rows, "SI-1")));
    expect(result.current.selectedRows.map((r) => r.sourceRefId)).toEqual(["SI-2"]);
    expect(result.current.selectedTotal).toBe(2500);
  });

  it("togglePageは全行の選択と全解除を行う", async () => {
    routeFetch();
    const useJournalSources = await importHook();

    const { result } = renderHook(() => useJournalSources(true));
    await waitFor(() => expect(result.current.rows).toHaveLength(2));

    act(() => result.current.togglePage());
    expect(result.current.selected.size).toBe(2);

    act(() => result.current.togglePage());
    expect(result.current.selected.size).toBe(0);
  });
});

describe("useJournalSources(確認プレビュー)", () => {
  it("未表示の伝票のプレビューを開くと確認APIを呼び、組を保持する。もう一度で閉じる", async () => {
    routeFetch();
    const useJournalSources = await importHook();

    const { result } = renderHook(() => useJournalSources(true));
    await waitFor(() => expect(result.current.rows).toHaveLength(2));

    await act(async () => {
      await result.current.togglePreview("SI-1");
    });
    expect(result.current.previews["SI-1"]).toEqual({
      loading: false,
      pairs: [{ debitAccountCode: "1101" }],
    });
    const previewCall = mockApiFetch.mock.calls.find((c) => String(c[0]).includes("/preview"));
    expect(previewCall?.[1]).toMatchObject({
      method: "POST",
      json: { kind: "sales_invoice", sourceRefId: "SI-1" },
    });

    await act(async () => {
      await result.current.togglePreview("SI-1");
    });
    expect(result.current.previews["SI-1"]).toBeUndefined();
  });

  it("プレビューの取得に失敗したら、その行にだけエラーを持たせる", async () => {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/journal-sources?")) return ROWS;
      if (url.startsWith("/api/journal-sources/preview")) throw new Error("科目が未設定です");
      return [];
    });
    const useJournalSources = await importHook();

    const { result } = renderHook(() => useJournalSources(true));
    await waitFor(() => expect(result.current.rows).toHaveLength(2));

    await act(async () => {
      await result.current.togglePreview("SI-2");
    });
    expect(result.current.previews["SI-2"]).toEqual({ loading: false, error: "科目が未設定です" });
  });
});

describe("useJournalSources(まとめて仕訳を作る)", () => {
  it("選んだ伝票を1件ずつ作成し、失敗があっても残りを続けて、結果と完了通知を返す", async () => {
    let postCount = 0;
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/journal-sources?")) return ROWS;
      if (url.startsWith("/api/journal-sources/post")) {
        postCount += 1;
        if (postCount === 1) throw new Error("通信エラー");
        return { success: true, message: "作成しました" };
      }
      return [];
    });
    const onPosted = vi.fn();
    const useJournalSources = await importHook();

    const { result } = renderHook(() => useJournalSources(true, onPosted));
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    act(() => result.current.togglePage());

    await act(async () => {
      await result.current.createSelected();
    });

    expect(postCount).toBe(2);
    expect(result.current.results).toEqual([
      { sourceRefId: "SI-1", ok: false, message: "通信エラー" },
      { sourceRefId: "SI-2", ok: true, message: "作成しました" },
    ]);
    expect(result.current.posting).toBe(false);
    expect(onPosted).toHaveBeenCalledTimes(1);
  });

  it("何も選んでいなければ作成APIを呼ばない", async () => {
    routeFetch();
    const useJournalSources = await importHook();

    const { result } = renderHook(() => useJournalSources(true));
    await waitFor(() => expect(result.current.rows).toHaveLength(2));

    await act(async () => {
      await result.current.createSelected();
    });

    expect(mockApiFetch.mock.calls.some((c) => String(c[0]).includes("/post"))).toBe(false);
  });
});
