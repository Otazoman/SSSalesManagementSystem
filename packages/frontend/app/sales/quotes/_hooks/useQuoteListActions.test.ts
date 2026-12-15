import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useQuoteListActions } from "./useQuoteListActions";
import type { QuoteRecord } from "../_types";

// PERF-12: 一括操作の選択は行データ単位で持つ(承認済みの見積だけ選択可)
const approvedQuote = (id: string) => ({ id, status: "APPROVED" }) as QuoteRecord;
import { issueReportPdf } from "../../../_shared/report-pdf/issue-report-pdf";

vi.mock("../../../_shared/report-pdf/issue-report-pdf", () => ({
  issueReportPdf: vi.fn(async () => ({ success: true })),
}));

// TSK-019: useQuoteListActions のテスト(削除・一括メール送信の確認と権限・複写・版の並び・検索条件のクリア)

function props(overrides: Partial<Parameters<typeof useQuoteListActions>[0]> = {}) {
  return {
    quotes: [] as QuoteRecord[],
    canDelete: true,
    syncQuotes: vi.fn(async () => {}),
    handleImportCSV: vi.fn(async () => true),
    handleDeleteQuote: vi.fn(async () => true),
    handleSubmitForApproval: vi.fn(async () => true),
    handleBulkMailSend: vi.fn(async () => true),
    setMessage: vi.fn(),
    setError: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useQuoteListActions: 削除", () => {
  it("削除の権限が無い時は、確認も削除も行わない", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props({ canDelete: false });
    const { result } = renderHook(() => useQuoteListActions(p));

    await act(async () => {
      await result.current.handleDeleteAction("QT-1");
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(p.handleDeleteQuote).not.toHaveBeenCalled();
  });

  it("確認でキャンセルしたら削除しない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const p = props();
    const { result } = renderHook(() => useQuoteListActions(p));

    await act(async () => {
      await result.current.handleDeleteAction("QT-1");
    });
    expect(p.handleDeleteQuote).not.toHaveBeenCalled();
  });

  it("確認で了承したら削除し、成功後に一覧を読み直す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props();
    const { result } = renderHook(() => useQuoteListActions(p));
    await waitFor(() => expect(p.syncQuotes).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.handleDeleteAction("QT-1");
    });
    expect(p.handleDeleteQuote).toHaveBeenCalledWith("QT-1");
    await waitFor(() => expect(p.syncQuotes).toHaveBeenCalledTimes(2));
  });
});

describe("useQuoteListActions: 一括メール送信", () => {
  it("選択が無い時は、確認も送信もしない", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props();
    const { result } = renderHook(() => useQuoteListActions(p));

    await act(async () => {
      await result.current.handleBulkMailSendAction();
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(p.handleBulkMailSend).not.toHaveBeenCalled();
  });

  it("選択した見積を送信し、成功したら選択を外す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props();
    const { result } = renderHook(() => useQuoteListActions(p));

    act(() => {
      result.current.quoteSelection.toggle(approvedQuote("QT-1"));
      result.current.quoteSelection.toggle(approvedQuote("QT-2"));
    });
    await act(async () => {
      await result.current.handleBulkMailSendAction();
    });
    expect(p.handleBulkMailSend).toHaveBeenCalledWith(["QT-1", "QT-2"]);
    expect(result.current.selectedQuoteIds).toEqual([]);
  });
});

describe("useQuoteListActions: 画面の切り替え・検索", () => {
  it("新規作成を開くと、番号を空にした入力画面へ切り替わる", () => {
    const { result } = renderHook(() => useQuoteListActions(props()));
    act(() => result.current.handleOpenNewForm());
    expect(result.current.viewMode).toBe("FORM");
    expect(result.current.quoteId).toBe("");
    expect(result.current.initialFormData).toBeNull();
  });

  it("検索条件をクリアすると、入力値と状態の絞り込みが初期値に戻る", async () => {
    const p = props();
    const { result } = renderHook(() => useQuoteListActions(p));
    act(() => {
      result.current.setFilters((prev) => ({ ...prev, title: "A社" }));
      result.current.setFilterStatus("APPROVED");
    });
    act(() => result.current.handleClearSearch());
    expect(result.current.filters.title).toBe("");
    expect(result.current.filterStatus).toBe("all");
  });

  it("同じ見積の版を、版の番号の大きい順に返す", () => {
    const base = { customerId: "P-1", title: null, quoteDate: "", validUntil: null, status: "DRAFT", totalAmount: 0, taxAmount: 0, memo: null, terms: null } as const;
    const quotes = [
      { ...base, id: "QT-1-1" },
      { ...base, id: "QT-1-3" },
      { ...base, id: "QT-1-2" },
      { ...base, id: "QT-2-1" },
    ] as QuoteRecord[];
    const { result } = renderHook(() => useQuoteListActions(props({ quotes })));
    act(() => result.current.setQuoteId("QT-1-1"));
    expect(result.current.getSiblingVersions().map((q) => q.id)).toEqual(["QT-1-3", "QT-1-2", "QT-1-1"]);
  });
});

describe("useQuoteListActions: 複写", () => {
  it("複写元の見積を取得し、番号・ステータス・添付を引き継がずに新規の入力画面を開く", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            id: "QT-1-1",
            title: "見積A",
            status: "APPROVED",
            customerId: "P-1",
            attachments: [{ id: "A-1", fileName: "x.pdf", storageType: "R2" }],
            items: [{ id: "I-1", itemId: "PRD-1", inputType: "MASTER", quantity: 1, unitPrice: 100 }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const p = props();
    const { result } = renderHook(() => useQuoteListActions(p));

    await act(async () => {
      await result.current.handleCopyToNewForm("QT-1-1");
    });
    expect(result.current.viewMode).toBe("FORM");
    expect(result.current.editingId).toBeNull();
    expect(result.current.initialFormData).toMatchObject({
      id: "",
      title: "見積A(コピー)",
      status: "DRAFT",
      attachments: [],
    });
    expect(result.current.initialFormData?.items?.[0]?.id).toBeUndefined();
    expect(p.setMessage).toHaveBeenLastCalledWith("見積[QT-1-1]を複写しました。内容を確認して保存してください");
  });
});

describe("useQuoteListActions: PDF生成", () => {
  it("PDF生成後は、詳細の再読込の後も成功メッセージが残る", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ id: "QT-1-1", title: "見積A", customerId: "P-1", items: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const p = props();
    const { result } = renderHook(() => useQuoteListActions(p));

    await act(async () => {
      await result.current.handleGeneratePDF("QT-1-1");
    });
    expect(issueReportPdf).toHaveBeenCalled();
    expect(p.setMessage).toHaveBeenLastCalledWith("✅ PDF見積書の生成に成功しました。添付ファイル欄をご確認ください。");
  });
});
