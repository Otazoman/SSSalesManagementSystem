import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useCashDisbursements } from "./useCashDisbursements";

// TSK-019: useCashDisbursements のテスト(単体支払の一覧・登録・支払への紐づけ・解除・削除・返金の操作(useCashDisbursements)を確かめる)
// 操作の確認はブラウザの confirm を使う(ConfirmProvider の外のため)。

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "CR-1",
  partnerId: "P-1",
  disbursementDate: "2026-09-10T00:00:00.000Z",
  amount: 3000,
  method: "BANK_TRANSFER",
  memo: null,
  status: "UNLINKED",
  paymentHeaderId: null,
  linkedAt: null,
  approvalStatus: "APPROVED",
  ...overrides,
});

// URL ごとに応答を変える簡易の fetch。呼び出しは calls に残す
function stubApi(routes: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push({
        url: u,
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return routes(u, init);
    }),
  );
  return calls;
}

const defaultRoutes = (url: string) => {
  if (url.startsWith("/api/partners")) return json([{ id: "P-1", name: "取引先1" }]);
  if (url.startsWith("/api/purchase-cash-disbursements?") || url === "/api/purchase-cash-disbursements") return json([row()]);
  return json({});
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useCashDisbursements: 一覧の読み込み・絞り込み", () => {
  it("有効になったら一覧と取引先を取得し、条件が空なら検索の条件を付けない", async () => {
    const calls = stubApi(defaultRoutes);
    const { result } = renderHook(() => useCashDisbursements(true));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.partners).toEqual([{ id: "P-1", name: "取引先1" }]);
    expect(calls.map((c) => c.url)).toContain("/api/purchase-cash-disbursements");
    expect(calls.map((c) => c.url)).toContain("/api/partners?status=all");
  });

  it("無効の間は一覧を取得しない", async () => {
    const calls = stubApi(defaultRoutes);
    renderHook(() => useCashDisbursements(false));
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toHaveLength(0);
  });

  it("条件を入力すると、空の条件と「すべて」の状態を外して検索する", async () => {
    const calls = stubApi(defaultRoutes);
    const { result } = renderHook(() => useCashDisbursements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.changeDraft("partnerId", "P-1");
      result.current.changeDraft("startDate", "2026-09-01");
    });

    await waitFor(() =>
      expect(calls.map((c) => c.url)).toContain("/api/purchase-cash-disbursements?partnerId=P-1&startDate=2026-09-01"),
    );
    expect(result.current.draft.status).toBe("all");
  });
});

describe("useCashDisbursements: 登録", () => {
  it("登録の内容を金額の数値・メモ空欄は null にして送り、完了文言を出して一覧を取り直す", async () => {
    const calls = stubApi((url) => {
      if (url === "/api/purchase-cash-disbursements/register")
        return json({ id: "CR-9", message: "仕訳を作成しました" });
      return defaultRoutes(url);
    });
    const { result } = renderHook(() => useCashDisbursements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.openRegister());
    act(() =>
      result.current.setRegisterForm((prev) => ({ ...prev, partnerId: "P-1", amount: "1500", memo: "" })),
    );
    await act(async () => {
      await result.current.submitRegister();
    });

    const reg = calls.find((c) => c.url === "/api/purchase-cash-disbursements/register");
    expect(reg?.method).toBe("POST");
    expect(reg?.body).toMatchObject({ partnerId: "P-1", amount: 1500, method: "BANK_TRANSFER", memo: null });
    expect(result.current.message).toBe("単体支払[CR-9]: 仕訳を作成しました");
    expect(result.current.showRegister).toBe(false);
    expect(result.current.saving).toBe(false);
  });

  it("登録に失敗したら、画面の上に出すエラーへ文言を入れ、モーダルは開いたままにする", async () => {
    stubApi((url) => {
      if (url === "/api/purchase-cash-disbursements/register") return json({ message: "取引先が不正です" }, 400);
      return defaultRoutes(url);
    });
    const { result } = renderHook(() => useCashDisbursements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.openRegister());
    await act(async () => {
      await result.current.submitRegister();
    });

    expect(result.current.error).toBe("取引先が不正です");
    expect(result.current.showRegister).toBe(true);
  });
});

describe("useCashDisbursements: 支払への紐づけ", () => {
  it("openLink は同じ取引先の、全額消込されていない支払だけを候補にする", async () => {
    const calls = stubApi((url) => {
      if (url.startsWith("/api/purchase-payments?"))
        return json({
          data: [
            { id: "BL-1", reconciliationStatus: "UNRECONCILED" },
            { id: "BL-2", reconciliationStatus: "RECONCILED" },
          ],
        });
      return defaultRoutes(url);
    });
    const { result } = renderHook(() => useCashDisbursements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.openLink(row() as never);
    });

    expect(calls.map((c) => c.url)).toContain("/api/purchase-payments?partnerId=P-1");
    expect(result.current.linkTarget?.id).toBe("CR-1");
    expect(result.current.paymentCandidates.map((p) => p.id)).toEqual(["BL-1"]);
  });

  it("submitLink は選んだ支払の ID を送り、完了文言を出して候補を閉じる", async () => {
    const calls = stubApi((url) => {
      if (url === "/api/purchase-cash-disbursements/CR-1/link") return json({ message: "消込しました" });
      return defaultRoutes(url);
    });
    const { result } = renderHook(() => useCashDisbursements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.openLink(row() as never);
    });
    await act(async () => {
      await result.current.submitLink("BL-1");
    });

    const link = calls.find((c) => c.url === "/api/purchase-cash-disbursements/CR-1/link");
    expect(link).toMatchObject({ method: "POST", body: { paymentHeaderId: "BL-1" } });
    expect(result.current.message).toBe("消込しました");
    expect(result.current.linkTarget).toBeNull();
  });
});

describe("useCashDisbursements: 解除・削除", () => {
  it("解除の確認でキャンセルしたら、解除の API を呼ばない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const calls = stubApi(defaultRoutes);
    const { result } = renderHook(() => useCashDisbursements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.unlink(row({ status: "LINKED", paymentHeaderId: "BL-1" }) as never);
    });
    expect(calls.some((c) => c.url.endsWith("/unlink"))).toBe(false);
  });

  it("解除の確認で OK なら解除の API を呼び、サーバーの文言を出す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const calls = stubApi((url) => {
      if (url.endsWith("/unlink")) return json({ message: "解除の承認を申請しました" });
      return defaultRoutes(url);
    });
    const { result } = renderHook(() => useCashDisbursements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.unlink(row({ status: "LINKED", paymentHeaderId: "BL-1" }) as never);
    });
    expect(calls).toContainEqual({ url: "/api/purchase-cash-disbursements/CR-1/unlink", method: "POST", body: undefined });
    expect(result.current.message).toBe("解除の承認を申請しました");
  });

  it("削除の確認でキャンセルしたら DELETE を送らず、OK なら削除して完了文言を出す", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const calls = stubApi(defaultRoutes);
    const { result } = renderHook(() => useCashDisbursements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.remove(row() as never);
    });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    await act(async () => {
      await result.current.remove(row() as never);
    });
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(calls).toContainEqual({ url: "/api/purchase-cash-disbursements/CR-1", method: "DELETE", body: undefined });
    expect(result.current.message).toBe("単体支払を削除しました");
  });
});

describe("useCashDisbursements: 返金", () => {
  it("返金の登録に成功したら true を返し、完了文言を出す", async () => {
    stubApi((url) => {
      if (url === "/api/purchase-refunds/register") return json({ id: "RF-1" });
      return defaultRoutes(url);
    });
    const { result } = renderHook(() => useCashDisbursements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ok = false;
    await act(async () => {
      ok = await result.current.submitRefund({
        sourceType: "CASH_DISBURSEMENT",
        sourceId: "CR-1",
        refundDate: "2026-11-01",
        amount: 2000,
        method: "CASH",
      });
    });
    expect(ok).toBe(true);
    expect(result.current.message).toBe("返金[RF-1]を登録しました");
  });

  it("返金の登録に失敗したら false を返し、エラーを出す", async () => {
    stubApi((url) => {
      if (url === "/api/purchase-refunds/register") return json({ message: "返金額が残額を超えています" }, 400);
      return defaultRoutes(url);
    });
    const { result } = renderHook(() => useCashDisbursements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ok = true;
    await act(async () => {
      ok = await result.current.submitRefund({
        sourceType: "CASH_DISBURSEMENT",
        sourceId: "CR-1",
        refundDate: "2026-11-01",
        amount: 999999,
        method: "CASH",
      });
    });
    expect(ok).toBe(false);
    expect(result.current.error).toBe("返金額が残額を超えています");
  });
});
