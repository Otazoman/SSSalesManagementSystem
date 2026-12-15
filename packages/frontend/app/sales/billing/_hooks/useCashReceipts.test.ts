import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useCashReceipts } from "./useCashReceipts";
import type { CashReceipt } from "../_types/cash-receipts";

// TSK-019: useCashReceipts のテスト(有効化前は読まない・絞り込みの反映・登録・請求への紐づけ候補・紐づけ解除の確認)

function receipt(overrides: Partial<CashReceipt> = {}): CashReceipt {
  return {
    id: "CR-1",
    partnerId: "P-1",
    receiptDate: "2026-09-10T00:00:00.000Z",
    amount: 3000,
    method: "BANK_TRANSFER",
    memo: null,
    status: "UNLINKED",
    billingHeaderId: null,
    linkedAt: null,
    approvalStatus: "APPROVED",
    ...overrides,
  } as CashReceipt;
}

function stubFetch(handler: (url: string, init?: RequestInit) => unknown = () => []) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = handler(String(url), init);
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const urls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map((c) => String(c[0]));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useCashReceipts: 一覧の読み込み", () => {
  it("有効になるまでは、入金も取引先も読まない", () => {
    const fetchMock = stubFetch();
    renderHook(() => useCashReceipts(false));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("有効になると入金の一覧を読み、取引先の全件は読まない(PERF-13)", async () => {
    const fetchMock = stubFetch((url) => (url.startsWith("/api/partners") ? [] : [receipt()]));
    const { result } = renderHook(() => useCashReceipts(true));

    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    expect(result.current.loading).toBe(false);
    expect(urls(fetchMock).some((u) => u.startsWith("/api/partners"))).toBe(false);
    expect(result.current).not.toHaveProperty("partners");
  });

  it("絞り込みの状態が「すべて」の時は、状態の条件を付けずに読む", async () => {
    const fetchMock = stubFetch();
    const { result } = renderHook(() => useCashReceipts(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.changeDraft("partnerId", "P-1"));
    await waitFor(() =>
      expect(urls(fetchMock)).toContain("/api/sales-cash-receipts?partnerId=P-1"),
    );
    expect(urls(fetchMock).filter((u) => u.startsWith("/api/sales-cash-receipts")).some((u) => u.includes("status="))).toBe(false);
  });

  it("絞り込みをクリアすると、初期の条件に戻る", async () => {
    const { result } = renderHook(() => useCashReceipts(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.changeDraft("startDate", "2026-01-01"));
    act(() => result.current.handleClear());
    expect(result.current.draft).toEqual({ partnerId: "", status: "all", startDate: "", endDate: "" });
  });
});

describe("useCashReceipts: 登録", () => {
  it("入力した内容で登録し、サーバーの文言を完了の表示にして一覧を読み直す", async () => {
    const fetchMock = stubFetch((url) =>
      url.endsWith("/register") ? { id: "CR-9", message: "仕訳を作成しました" } : [],
    );
    const { result } = renderHook(() => useCashReceipts(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.openRegister());
    act(() =>
      result.current.setRegisterForm({
        partnerId: "P-1",
        receiptDate: "2026-09-10",
        amount: "5000",
        method: "CASH",
        memo: "",
      }),
    );
    await act(async () => {
      await result.current.submitRegister();
    });

    const registerCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/register"));
    const sent = JSON.parse((registerCall![1] as RequestInit).body as string);
    expect(sent).toMatchObject({ partnerId: "P-1", amount: 5000, method: "CASH", memo: null });
    expect(result.current.message).toBe("入金[CR-9]: 仕訳を作成しました");
    expect(result.current.showRegister).toBe(false);
  });
});

describe("useCashReceipts: 請求への紐づけ", () => {
  it("紐づけの候補は、同じ取引先の全額消込済みの請求を除く", async () => {
    stubFetch((url) =>
      url.startsWith("/api/sales-billing")
        ? [
            { id: "BL-1", reconciliationStatus: "UNRECONCILED" },
            { id: "BL-2", reconciliationStatus: "RECONCILED" },
          ]
        : [],
    );
    const { result } = renderHook(() => useCashReceipts(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.openLink(receipt());
    });
    expect(result.current.linkTarget?.id).toBe("CR-1");
    expect(result.current.billingCandidates.map((b) => b.id)).toEqual(["BL-1"]);
  });

  it("選んだ請求へ紐づけ、完了の表示を出して紐づけ先を閉じる", async () => {
    const fetchMock = stubFetch((url) =>
      url.endsWith("/link") ? { message: "請求へ紐づけて消込しました" } : [],
    );
    const { result } = renderHook(() => useCashReceipts(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.openLink(receipt());
    });
    await act(async () => {
      await result.current.submitLink("BL-1");
    });
    const linkCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/CR-1/link"));
    expect(JSON.parse((linkCall![1] as RequestInit).body as string)).toEqual({ billingHeaderId: "BL-1" });
    expect(result.current.message).toBe("請求へ紐づけて消込しました");
    expect(result.current.linkTarget).toBeNull();
  });
});

describe("useCashReceipts: 削除と紐づけの解除", () => {
  it("削除の確認でキャンセルしたら、削除の API を呼ばない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const fetchMock = stubFetch();
    const { result } = renderHook(() => useCashReceipts(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.remove(receipt());
    });
    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === "DELETE")).toBe(false);
  });

  it("紐づけの解除を了承すると解除の API を呼び、サーバーの文言を表示する", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetchMock = stubFetch((url) =>
      url.endsWith("/unlink") ? { message: "入金の紐づけを解除しました" } : [],
    );
    const { result } = renderHook(() => useCashReceipts(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.unlink(receipt({ status: "LINKED", billingHeaderId: "BL-1" }));
    });
    expect(fetchMock.mock.calls.some((c) => String(c[0]) === "/api/sales-cash-receipts/CR-1/unlink")).toBe(true);
    expect(result.current.message).toBe("入金の紐づけを解除しました");
  });
});
