import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useOrderListActions } from "./useOrderListActions";
import type { OrderItem } from "../_types";
import { issueReportPdf } from "../../../_shared/report-pdf/issue-report-pdf";

vi.mock("../../../_shared/report-pdf/issue-report-pdf", () => ({
  issueReportPdf: vi.fn(async () => ({ success: true })),
}));

// TSK-019: useOrderListActions のテスト(削除・一括メール送信・一括出荷計画の開閉・複写・新規作成の初期化)

function props(overrides: Partial<Parameters<typeof useOrderListActions>[0]> = {}) {
  return {
    canDelete: true,
    syncOrders: vi.fn(async () => {}),
    handleImportCSV: vi.fn(async () => true),
    handleDeleteOrder: vi.fn(async () => true),
    handleSubmitForApproval: vi.fn(async () => true),
    handleRetryBackorder: vi.fn(async () => true),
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

describe("useOrderListActions: 削除", () => {
  it("削除の権限が無い時は、確認も削除も行わない", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props({ canDelete: false });
    const { result } = renderHook(() => useOrderListActions(p));

    await act(async () => {
      await result.current.handleDeleteAction("SO-1");
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(p.handleDeleteOrder).not.toHaveBeenCalled();
  });

  it("確認を了承すると削除し、成功したら一覧を読み直す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props();
    const { result } = renderHook(() => useOrderListActions(p));
    await waitFor(() => expect(p.syncOrders).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.handleDeleteAction("SO-1");
    });
    expect(p.handleDeleteOrder).toHaveBeenCalledWith("SO-1");
    await waitFor(() => expect(p.syncOrders).toHaveBeenCalledTimes(2));
  });

  it("削除に失敗したら、一覧を読み直さない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props({ handleDeleteOrder: vi.fn(async () => false) });
    const { result } = renderHook(() => useOrderListActions(p));
    await waitFor(() => expect(p.syncOrders).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.handleDeleteAction("SO-1");
    });
    expect(p.handleDeleteOrder).toHaveBeenCalled();
    expect(p.syncOrders).toHaveBeenCalledTimes(1);
  });
});

describe("useOrderListActions: 一括操作", () => {
  it("一括メール送信は、選択が無い時は何もしない", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props();
    const { result } = renderHook(() => useOrderListActions(p));

    await act(async () => {
      await result.current.handleBulkMailSendAction();
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(p.handleBulkMailSend).not.toHaveBeenCalled();
  });

  it("一括メール送信は、選択した受注を送り、成功したら選択を外す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props();
    const { result } = renderHook(() => useOrderListActions(p));

    act(() => result.current.setSelectedOrderIds(["SO-1", "SO-2"]));
    await act(async () => {
      await result.current.handleBulkMailSendAction();
    });
    expect(p.handleBulkMailSend).toHaveBeenCalledWith(["SO-1", "SO-2"]);
    expect(result.current.selectedOrderIds).toEqual([]);
  });

  it("一括出荷計画は、選択が無い時は開かず、選択がある時だけ開く", () => {
    const { result } = renderHook(() => useOrderListActions(props()));

    act(() => result.current.handleOpenBulkShipmentModal());
    expect(result.current.showBulkShipmentModal).toBe(false);

    act(() => result.current.setSelectedOrderIds(["SO-1"]));
    act(() => result.current.handleOpenBulkShipmentModal());
    expect(result.current.showBulkShipmentModal).toBe(true);
  });

  it("バックオーダーの再引当は、成功したら一覧を読み直す", async () => {
    const p = props();
    const { result } = renderHook(() => useOrderListActions(p));
    await waitFor(() => expect(p.syncOrders).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.handleRetryBackorderAction("SO-1");
    });
    expect(p.handleRetryBackorder).toHaveBeenCalledWith("SO-1");
    await waitFor(() => expect(p.syncOrders).toHaveBeenCalledTimes(2));
  });
});

describe("useOrderListActions: 画面の切り替え", () => {
  it("新規作成を開くと、番号を空にした入力画面へ切り替わる", () => {
    const { result } = renderHook(() => useOrderListActions(props()));
    act(() => result.current.handleOpenNewForm());
    expect(result.current.viewMode).toBe("FORM");
    expect(result.current.orderId).toBe("");
    expect(result.current.editingId).toBeNull();
  });

  it("見積からの作成は、受注の入力画面へ初期値を渡して開く(保存はしない)", () => {
    const p = props();
    const { result } = renderHook(() => useOrderListActions(p));
    act(() => result.current.setShowQuotePicker(true));

    act(() =>
      result.current.handlePrefillFromQuote({ companyName: "A社" } as never),
    );
    expect(result.current.viewMode).toBe("FORM");
    expect(result.current.showQuotePicker).toBe(false);
    expect(result.current.editingId).toBeNull();
    expect(result.current.initialFormData).toMatchObject({ companyName: "A社" });
    expect(p.handleSubmitForApproval).not.toHaveBeenCalled();
  });

  it("検索条件をクリアすると、入力値と状態の絞り込みが初期値に戻る", () => {
    const { result } = renderHook(() => useOrderListActions(props()));
    act(() => {
      result.current.setFilters((prev) => ({ ...prev, hasBackorder: "1", title: "A" }));
      result.current.setFilterStatus("APPROVED");
    });
    act(() => result.current.handleClearSearch());
    expect(result.current.filters.hasBackorder).toBe("");
    expect(result.current.filters.title).toBe("");
    expect(result.current.filterStatus).toBe("all");
  });
});

describe("useOrderListActions: 複写", () => {
  it("複写元の受注の番号・ステータス・出荷の指定を引き継がず、新規の入力画面を開く", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            id: "SO-1",
            hasPendingUpdateRequest: true,
            title: "受注A",
            status: "APPROVED",
            orderDate: "2026-01-01",
            sourceQuoteId: "QT-1-1",
            isPrepaid: true,
            prepaidAt: "2026-01-02",
            attachments: [{ id: "A-1", fileName: "x.pdf", storageType: "R2" }],
            items: [
              {
                id: "I-1",
                salesOrderId: "SO-1",
                itemId: "PRD-1",
                inputType: "MASTER",
                quantity: 2,
                unitPrice: 100,
                sourceQuoteItemId: "QI-1",
                deliveryDate: "2026-02-01",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const p = props();
    const { result } = renderHook(() => useOrderListActions(p));

    await act(async () => {
      await result.current.handleCopyToNewForm("SO-1");
    });
    expect(result.current.viewMode).toBe("FORM");
    expect(result.current.editingId).toBeNull();
    expect(result.current.initialFormData).toMatchObject({
      id: "",
      title: "受注A(コピー)",
      status: "DRAFT",
      hasPendingUpdateRequest: false,
      sourceQuoteId: null,
      isPrepaid: false,
      prepaidAt: null,
      attachments: [],
    });
    const item = result.current.initialFormData?.items?.[0];
    expect(item).toMatchObject({ itemId: "PRD-1", quantity: 2, unitPrice: 100, sourceQuoteItemId: null, deliveryDate: null });
    expect(item?.id).toBeUndefined();
    expect((item as (OrderItem & { salesOrderId?: unknown }) | undefined)?.salesOrderId).toBeUndefined();
    expect(p.setMessage).toHaveBeenLastCalledWith("受注[SO-1]を複写しました。内容を確認して保存してください");
  });
});

describe("useOrderListActions: PDF生成", () => {
  it("PDF生成後は、詳細の再読込の後も成功メッセージが残る", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ id: "SO-1", title: "受注A", status: "APPROVED", items: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const p = props();
    const { result } = renderHook(() => useOrderListActions(p));

    await act(async () => {
      await result.current.handleGeneratePDF("SO-1");
    });
    expect(issueReportPdf).toHaveBeenCalled();
    expect(p.setMessage).toHaveBeenLastCalledWith("✅ 注文請書PDFの生成に成功しました。添付ファイル欄をご確認ください。");
  });
});
