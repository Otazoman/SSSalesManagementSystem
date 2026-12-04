import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useBillingActions } from "./useBillingActions";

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
    useBillingActions({
      syncBillings: vi.fn(async () => {}),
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

describe("useBillingActions: 請求の削除", () => {
  const jsonResponse = () =>
    new Response(JSON.stringify({ message: "請求情報を削除しました" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  it("確認でOKなら DELETE を送り、詳細を閉じて一覧を読み直す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => jsonResponse());
    vi.stubGlobal("fetch", fetchMock);
    const syncBillings = vi.fn(async () => {});
    const setMessage = vi.fn();
    const { result } = renderHook(() =>
      useBillingActions({
        syncBillings,
        handleImportCSV: vi.fn(async () => true),
        setMessage,
        setError: vi.fn(),
      }),
    );
    syncBillings.mockClear();

    let deleted = false;
    await act(async () => {
      deleted = await result.current.handleDeleteBilling("BL-1");
    });

    expect(fetchMock).toHaveBeenCalledWith("/api/sales-billing/BL-1", expect.objectContaining({ method: "DELETE" }));
    expect(deleted).toBe(true);
    expect(syncBillings).toHaveBeenCalledTimes(1);
    expect(setMessage).toHaveBeenLastCalledWith("請求情報を削除しました");
  });

  it("確認でキャンセルすると、削除の通信を送らない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => jsonResponse());
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() =>
      useBillingActions({
        syncBillings: vi.fn(async () => {}),
        handleImportCSV: vi.fn(async () => true),
        setMessage: vi.fn(),
        setError: vi.fn(),
      }),
    );

    let deleted = true;
    await act(async () => {
      deleted = await result.current.handleDeleteBilling("BL-1");
    });

    expect(deleted).toBe(false);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });
});

describe("useBillingActions: BUG-060 入金消込のCSV取込", () => {
  it("記録を追加する取込であることを確認し、入金消込の取込先へ送る", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { result, handleImportCSV } = renderActions();

    await act(async () => {
      await result.current.handlePaymentReceiptsCSVImportChange(fileEvent());
    });

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("2回取り込むとエラー"));
    expect(handleImportCSV).toHaveBeenCalledWith(expect.any(File), "/api/sales-billing/payment-receipts/bulk-register");
  });

  it("確認でキャンセルすると取り込まない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result, handleImportCSV } = renderActions();

    await act(async () => {
      await result.current.handlePaymentReceiptsCSVImportChange(fileEvent());
    });

    expect(handleImportCSV).not.toHaveBeenCalled();
  });
});
