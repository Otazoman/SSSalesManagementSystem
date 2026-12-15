import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { usePaymentActions } from "./usePaymentActions";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderActions(handleImportCSV = vi.fn(async () => true)) {
  const { result } = renderHook(() =>
    usePaymentActions({
      syncPayments: vi.fn(async () => {}),
      handleImportCSV,
      setMessage: vi.fn(),
      setError: vi.fn(),
    }),
  );
  return { result, handleImportCSV };
}

const fileEvent = () => {
  const file = new File(["header"], "recon.csv", { type: "text/csv" });
  return { target: { files: [file], value: "recon.csv" } } as unknown as React.ChangeEvent<HTMLInputElement>;
};

describe("usePaymentActions: BUG-060 支払消込のCSV取込", () => {
  it("記録を追加する取込であることを確認し、支払消込の取込先へ送る", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { result, handleImportCSV } = renderActions();

    await act(async () => {
      await result.current.handleDisbursementsCSVImportChange(fileEvent());
    });

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("2回取り込むとエラー"));
    expect(handleImportCSV).toHaveBeenCalledWith(expect.any(File), "/api/purchase-payments/disbursements/bulk-register");
  });

  it("確認でキャンセルすると取り込まない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result, handleImportCSV } = renderActions();

    await act(async () => {
      await result.current.handleDisbursementsCSVImportChange(fileEvent());
    });

    expect(handleImportCSV).not.toHaveBeenCalled();
  });
});

// PERF-12: 条件に合う全件の選択と、全銀振込データの上限(100件)(支払)
describe("usePaymentActions: 条件に合う全件の選択と全銀の上限(PERF-12)", () => {
  const LIST_URL = "/api/purchase-payments?status=all";
  const payment = (id: string) => ({ id, reconciliationStatus: "UNRECONCILED" });
  const respondWith = (count: number) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body = url.includes("select-all")
          ? { items: Array.from({ length: count }, (_, i) => payment(`P-${i}`)) }
          : [];
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );

  function renderWith(setError = vi.fn()) {
    return renderHook(() =>
      usePaymentActions({
        listUrl: LIST_URL,
        syncPayments: vi.fn(async () => {}),
        handleImportCSV: vi.fn(async () => true),
        setMessage: vi.fn(),
        setError,
      }),
    );
  }

  it("条件に合う全件を選択できる", async () => {
    respondWith(3);
    const { result } = renderWith();
    await act(async () => {
      await result.current.paymentSelectAll.selectAllMatching();
    });
    expect(result.current.selectedPaymentIds.length).toBe(3);
  });

  it("100件を超えて選んだ時は、振込データ作成の画面を開かず案内を出す", async () => {
    respondWith(101);
    const setError = vi.fn();
    const { result } = renderWith(setError);
    await act(async () => {
      await result.current.paymentSelectAll.selectAllMatching();
    });
    act(() => result.current.handleOpenFirmBankingModal());
    expect(result.current.isFirmBankingModalOpen).toBe(false);
    expect(setError).toHaveBeenLastCalledWith("全銀振込データは一度に 100 件までです。選択を減らしてください");
  });

  it("100件までなら振込データ作成の画面を開く", async () => {
    respondWith(100);
    const { result } = renderWith();
    await act(async () => {
      await result.current.paymentSelectAll.selectAllMatching();
    });
    act(() => result.current.handleOpenFirmBankingModal());
    expect(result.current.isFirmBankingModalOpen).toBe(true);
  });

  it("振込データのダウンロードの確認をキャンセルすると、ダウンロードの通信をしない", async () => {
    respondWith(2);
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result } = renderWith();
    await act(async () => {
      await result.current.paymentSelectAll.selectAllMatching();
    });
    act(() => result.current.handleOpenFirmBankingModal());
    vi.mocked(fetch).mockClear();

    await act(async () => {
      await result.current.handleDownloadFirmBanking();
    });
    expect(window.confirm).toHaveBeenCalledWith("2件を処理します。よろしいですか？");
    expect(fetch).not.toHaveBeenCalledWith("/api/purchase-payments/firm-banking-export", expect.anything());
  });
});
