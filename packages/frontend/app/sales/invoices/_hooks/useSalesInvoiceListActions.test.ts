import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useSalesInvoiceListActions } from "./useSalesInvoiceListActions";
import type { SalesInvoiceRecord } from "../_types";
import { issueReportPdf } from "../../../_shared/report-pdf/issue-report-pdf";

vi.mock("../../../_shared/report-pdf/issue-report-pdf", () => ({
  issueReportPdf: vi.fn(async () => ({ success: true })),
}));

// TSK-019: useSalesInvoiceListActions のテスト(削除の確認と権限・一括メール送信・赤伝の起票・検索条件のクリア)

function props(overrides: Partial<Parameters<typeof useSalesInvoiceListActions>[0]> = {}) {
  return {
    canDelete: true,
    syncInvoices: vi.fn(async () => {}),
    handleImportCSV: vi.fn(async () => true),
    handleDeleteInvoice: vi.fn(async () => true),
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

describe("useSalesInvoiceListActions: 削除", () => {
  it("削除の権限が無い時は、確認も削除も行わない", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props({ canDelete: false });
    const { result } = renderHook(() => useSalesInvoiceListActions(p));

    await act(async () => {
      await result.current.handleDeleteAction("SI-1");
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(p.handleDeleteInvoice).not.toHaveBeenCalled();
  });

  it("確認でキャンセルしたら削除しない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const p = props();
    const { result } = renderHook(() => useSalesInvoiceListActions(p));

    await act(async () => {
      await result.current.handleDeleteAction("SI-1");
    });
    expect(p.handleDeleteInvoice).not.toHaveBeenCalled();
  });

  it("確認を了承すると削除し、成功したら一覧を読み直す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props();
    const { result } = renderHook(() => useSalesInvoiceListActions(p));
    await waitFor(() => expect(p.syncInvoices).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.handleDeleteAction("SI-1");
    });
    expect(p.handleDeleteInvoice).toHaveBeenCalledWith("SI-1");
    await waitFor(() => expect(p.syncInvoices).toHaveBeenCalledTimes(2));
  });
});

describe("useSalesInvoiceListActions: 一括メール送信", () => {
  it("選択が無い時は、確認も送信もしない", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props();
    const { result } = renderHook(() => useSalesInvoiceListActions(p));

    await act(async () => {
      await result.current.handleBulkMailSendAction();
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(p.handleBulkMailSend).not.toHaveBeenCalled();
  });

  it("選択した売上を送り、成功したら選択を外す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props();
    const { result } = renderHook(() => useSalesInvoiceListActions(p));

    act(() => {
      result.current.invoiceSelection.toggle({ id: "SI-1", status: "APPROVED" } as SalesInvoiceRecord);
      result.current.invoiceSelection.toggle({ id: "SI-2", status: "APPROVED" } as SalesInvoiceRecord);
    });
    await act(async () => {
      await result.current.handleBulkMailSendAction();
    });
    expect(p.handleBulkMailSend).toHaveBeenCalledWith(["SI-1", "SI-2"]);
    expect(result.current.selectedInvoiceIds).toEqual([]);
  });
});

describe("useSalesInvoiceListActions: 赤伝・画面の切り替え", () => {
  it("赤伝の起票は、元の売上を取得して赤伝の元として保持し、新規の入力画面を開く", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ id: "SI-1", title: "売上A", totalAmount: 1000 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const { result } = renderHook(() => useSalesInvoiceListActions(props()));

    await act(async () => {
      await result.current.handleIssueRedSlip("SI-1");
    });
    expect(result.current.viewMode).toBe("FORM");
    expect(result.current.editingId).toBeNull();
    expect(result.current.redSlipSource).toMatchObject({ id: "SI-1", title: "売上A" });
  });

  it("新規作成を開くと、赤伝の元の情報は消える", async () => {
    const { result } = renderHook(() => useSalesInvoiceListActions(props()));
    act(() => result.current.setInvoiceId("SI-9"));
    act(() => result.current.handleOpenNewForm());
    expect(result.current.redSlipSource).toBeNull();
    expect(result.current.invoiceId).toBe("");
    expect(result.current.viewMode).toBe("FORM");
  });

  it("検索条件をクリアすると、入力値と状態の絞り込みが初期値に戻る", () => {
    const { result } = renderHook(() => useSalesInvoiceListActions(props()));
    act(() => {
      result.current.setFilters((prev) => ({ ...prev, documentType: "RETURN", title: "A" }));
      result.current.setFilterStatus("APPROVED");
    });
    act(() => result.current.handleClearSearch());
    expect(result.current.filters.documentType).toBe("");
    expect(result.current.filters.title).toBe("");
    expect(result.current.filterStatus).toBe("all");
  });
});

describe("useSalesInvoiceListActions: PDF生成", () => {
  it("PDF生成後は、詳細の再読込の後も成功メッセージが残る", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ id: "SI-1", title: "売上A", items: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const p = props();
    const { result } = renderHook(() => useSalesInvoiceListActions(p));

    await act(async () => {
      await result.current.handleGeneratePDF("SI-1");
    });
    expect(issueReportPdf).toHaveBeenCalled();
    expect(p.setMessage).toHaveBeenLastCalledWith("✅ 請求書PDFの生成に成功しました。添付ファイル欄をご確認ください。");
  });
});
