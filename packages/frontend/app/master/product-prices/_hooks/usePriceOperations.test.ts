import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { usePriceOperations } from "./usePriceOperations";
import type { PriceRecord } from "../_types";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function defaultProps() {
  return { canCreate: true, canUpdate: true, canDelete: true };
}

const suspendTarget: PriceRecord = {
  id: "PRICE-1",
  itemId: "ITEM-1",
  priceType: "SALES",
  partnerId: null,
  minQuantity: 1,
  unitPrice: 100,
  unitCode: "KG",
  status: "active",
};

function mockLookups(fetchSpy: ReturnType<typeof vi.fn>, opts: { prices?: unknown[] } = {}) {
  fetchSpy.mockImplementation(async (url: string) => {
    const u = url.toString();
    if (u.includes("/api/company-settings")) return jsonResponse({ is_pagination_enabled: false });
    if (u.includes("/api/products")) {
      return jsonResponse([{ id: "ITEM-1", name: "品目A", baseUnitCode: "KG" }]);
    }
    if (u.includes("/api/partners")) {
      return jsonResponse([{ id: "CUST-1", name: "得意先A" }]);
    }
    if (u.includes("/api/units")) return jsonResponse([{ code: "PCS", name: "個" }]);
    if (u.includes("/api/product-prices")) return jsonResponse(opts.prices ?? []);
    return jsonResponse({});
  });
}

beforeEach(() => {
  vi.stubGlobal("confirm", vi.fn(() => true));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("usePriceOperations", () => {
  it("初期ロードでitems/partners/unitsを取得し、formDataのitemId/unitCodeを先頭品目に合わせる", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => usePriceOperations(defaultProps()));

    await waitFor(() => expect(result.current.items).toEqual([
      { id: "ITEM-1", name: "品目A", baseUnitCode: "KG" },
    ]));
    expect(result.current.formData.itemId).toBe("ITEM-1");
    expect(result.current.formData.unitCode).toBe("KG");
  });

  it("itemId変更時は選択品目のbaseUnitCodeへunitCodeを自動追従する", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations(defaultProps()));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    act(() => {
      result.current.handleInputChange("itemId", "ITEM-1");
    });

    expect(result.current.formData.unitCode).toBe("KG");
  });

  it("承認ワークフロー無効の新規登録: /api/product-prices/registerへPOSTする", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations(defaultProps()));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    fetchSpy.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.toString().includes("/api/product-prices/register")) {
        const body = JSON.parse(init?.body as string);
        expect(body.itemId).toBe("ITEM-1");
        return jsonResponse({ id: "PRICE-1" });
      }
      return jsonResponse([]);
    });

    act(() => {
      result.current.handleInputChange("unitPrice", 1000);
      result.current.handleInputChange("minQuantity", 10);
    });

    let submitResult: boolean | undefined;
    await act(async () => {
      submitResult = await result.current.handleSubmit({
        preventDefault: () => {},
      } as React.SyntheticEvent);
    });

    expect(submitResult).toBe(true);
    expect(result.current.message).toBe("新しい契約個別単価を設定しました");
  });

  it("対象品目が未選択の場合はhandleSubmitがfalseを返しfetchしない", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations(defaultProps()));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    act(() => {
      result.current.handleInputChange("itemId", "");
    });

    fetchSpy.mockClear();
    let submitResult: boolean | undefined;
    await act(async () => {
      submitResult = await result.current.handleSubmit({
        preventDefault: () => {},
      } as React.SyntheticEvent);
    });

    expect(submitResult).toBe(false);
    expect(result.current.error).toBe("対象品目を選択してください");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("承認ワークフロー有効の新規登録: 仮登録(temporary)後にapprovals/request-updateを申請する", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() =>
      usePriceOperations({ ...defaultProps(), isProductPriceWfEnabled: true }),
    );
    await waitFor(() => expect(result.current.items.length).toBe(1));

    const calledUrls: string[] = [];
    fetchSpy.mockImplementation(async (url: string, init?: RequestInit) => {
      calledUrls.push(url.toString());
      if (url.toString().includes("/api/product-prices/register")) {
        const body = JSON.parse(init?.body as string);
        expect(body.status).toBe("temporary");
        return jsonResponse({ id: "PRICE-1" });
      }
      if (url.toString().includes("/api/approvals/request-update")) {
        const body = JSON.parse(init?.body as string);
        expect(body.targetType).toBe("master_prices");
        expect(body.targetId).toBe("PRICE-1");
        expect(body.payload.status).toBe("active");
      }
      return jsonResponse({});
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as React.SyntheticEvent);
    });

    expect(calledUrls.some((u) => u.includes("/api/product-prices/register"))).toBe(true);
    expect(calledUrls.some((u) => u.includes("/api/approvals/request-update"))).toBe(true);
    expect(result.current.message).toBe(
      "単価設定を仮登録し、承認を申請しました(承認待ち)",
    );
  });

  it("追加要望F: 複数部署所属時、選択中の申請部署をrequest-updateのペイロードに含める", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const departments = [
      { surrogateId: "dept-a", id: "D001", name: "営業統括部" },
      { surrogateId: "dept-b", id: "D002", name: "人事総務部" },
    ];
    const { result } = renderHook(() =>
      usePriceOperations({
        ...defaultProps(),
        isProductPriceWfEnabled: true,
        departments,
      }),
    );
    await waitFor(() => expect(result.current.items.length).toBe(1));
    expect(result.current.applicantDepartmentSurrogateId).toBe("dept-a");
    act(() => result.current.setApplicantDepartmentSurrogateId("dept-b"));

    const calledUrls: { url: string; body: Record<string, unknown> | null }[] = [];
    fetchSpy.mockImplementation(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(init.body as string) : null;
      calledUrls.push({ url: url.toString(), body });
      if (url.toString().includes("/api/product-prices/register")) {
        return jsonResponse({ id: "PRICE-1" });
      }
      return jsonResponse({});
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as React.SyntheticEvent);
    });

    const request = calledUrls.find((c) => c.url.includes("/api/approvals/request-update"));
    expect(request!.body?.applicantDepartmentSurrogateId).toBe("dept-b");
  });

  it("handleDeletePriceは確認キャンセル時はDELETEを呼ばない", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false));
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations(defaultProps()));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    await act(async () => {
      await result.current.handleDeletePrice("PRICE-1");
    });

    expect(fetchSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/product-prices/PRICE-1"),
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("handleSuspendPrice(承認無効)は/api/product-prices/:id/suspendをPOSTで呼ぶ(/registerは呼ばない)", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations(defaultProps()));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    fetchSpy.mockClear();
    fetchSpy.mockImplementation(async () => jsonResponse({ success: true, message: "単価設定を無効化しました" }));

    await act(async () => {
      await result.current.handleSuspendPrice(suspendTarget);
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/api/product-prices/PRICE-1/suspend"),
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetchSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/product-prices/register"),
      expect.anything(),
    );
    expect(result.current.message).toBe("単価設定を無効化しました");
  });

  it("handleSuspendPrice(承認無効)は登録の権限が無くても、削除の権限があれば呼べる", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations({ ...defaultProps(), canCreate: false }));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    fetchSpy.mockClear();
    fetchSpy.mockImplementation(async () => jsonResponse({ success: true, message: "単価設定を無効化しました" }));

    await act(async () => {
      await result.current.handleSuspendPrice(suspendTarget);
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/api/product-prices/PRICE-1/suspend"),
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.current.message).toBe("単価設定を無効化しました");
  });

  it("handleSuspendPrice(承認無効)は削除の権限が無ければ呼ばない", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations({ ...defaultProps(), canDelete: false }));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    fetchSpy.mockClear();
    await act(async () => {
      await result.current.handleSuspendPrice(suspendTarget);
    });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("handleSuspendPrice(承認有効)は更新の権限が無ければ呼ばない(仮登録の PUT が要るため)", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() =>
      usePriceOperations({ ...defaultProps(), canUpdate: false, isProductPriceWfEnabled: true }),
    );
    await waitFor(() => expect(result.current.items.length).toBe(1));

    fetchSpy.mockClear();
    await act(async () => {
      await result.current.handleSuspendPrice(suspendTarget);
    });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("handleSuspendPrice(承認有効)は仮登録(PUT /:id・temporary)のあと承認を申請する(/registerは呼ばない)", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations({ ...defaultProps(), isProductPriceWfEnabled: true }));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    fetchSpy.mockClear();
    fetchSpy.mockImplementation(async () => jsonResponse({ success: true, message: "単価設定を更新しました" }));

    await act(async () => {
      await result.current.handleSuspendPrice(suspendTarget);
    });

    // 仮登録は PUT(更新の権限)で行い、そのあと承認を申請する(この順番)
    const calls = fetchSpy.mock.calls.map(([url, init]) => ({ url: url.toString(), method: init?.method }));
    expect(calls[0]).toMatchObject({ url: expect.stringContaining("/api/product-prices/PRICE-1"), method: "PUT" });
    expect(calls[1]).toMatchObject({ url: expect.stringContaining("/api/approvals/request-update"), method: "POST" });
    expect(calls.some((c) => c.url.includes("/api/product-prices/register"))).toBe(false);
    expect(calls.some((c) => c.url.includes("/suspend"))).toBe(false);
    expect(result.current.message).toBe("単価設定の無効化をワークフローへ申請しました(承認待ちロック)");
  });

  it("handleSuspendPrice(承認有効)の仮登録(PUT)は status を temporary にし、申請の payload は suspended にする", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations({ ...defaultProps(), isProductPriceWfEnabled: true }));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    fetchSpy.mockClear();
    fetchSpy.mockImplementation(async () => jsonResponse({ success: true, message: "単価設定を更新しました" }));

    await act(async () => {
      await result.current.handleSuspendPrice(suspendTarget);
    });

    const putInit = fetchSpy.mock.calls[0][1];
    expect(JSON.parse(putInit.body)).toMatchObject({ status: "temporary", unitPrice: 100 });
    const requestInit = fetchSpy.mock.calls[1][1];
    expect(JSON.parse(requestInit.body).payload).toMatchObject({ status: "suspended", previousStatus: "active" });
  });

  it("handleClearFiltersはすべての検索条件を空にする", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations(defaultProps()));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    act(() => {
      result.current.setSearchItemId("X");
      result.current.setSearchPriceType("SALES");
      result.current.setSearchPartnerId("CUST-1");
      result.current.setSearchStatus("active");
    });

    act(() => {
      result.current.handleClearFilters();
    });

    expect(result.current.searchItemId).toBe("");
    expect(result.current.searchPriceType).toBe("");
    expect(result.current.searchPartnerId).toBe("");
    expect(result.current.searchStatus).toBe("");
  });

  // 既存の行の編集は更新の権限で PUT /:id、新規の行の登録は登録の権限で POST /register を使う
  it("既存行の編集(承認無効)は PUT /api/product-prices/:id を呼び、/register は呼ばない", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations(defaultProps()));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    act(() => result.current.handleEditSelect(suspendTarget));
    fetchSpy.mockClear();
    fetchSpy.mockImplementation(async () => jsonResponse({ success: true, message: "単価設定を更新しました" }));

    let submitResult: boolean | undefined;
    await act(async () => {
      submitResult = await result.current.handleSubmit({ preventDefault: () => {} } as React.SyntheticEvent);
    });

    expect(submitResult).toBe(true);
    // 保存のあとの一覧の再取得(GET)は除く
    const writes = fetchSpy.mock.calls.filter(([, init]) => init?.method !== undefined);
    expect(writes).toHaveLength(1);
    const [url, init] = writes[0];
    expect(url.toString()).toContain("/api/product-prices/PRICE-1");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(init?.body as string)).toMatchObject({ itemId: "ITEM-1", unitPrice: 100, status: "active" });
    expect(result.current.message).toBe("契約単価および適用最小数量を正常に上書き修正しました");
  });

  it("既存行の編集(承認有効・変更申請)は PUT で仮登録(temporary)したあと UPDATE を申請する", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() =>
      usePriceOperations({ ...defaultProps(), isProductPriceWfEnabled: true }),
    );
    await waitFor(() => expect(result.current.items.length).toBe(1));

    act(() => result.current.handleEditSelect(suspendTarget));
    fetchSpy.mockClear();
    fetchSpy.mockImplementation(async (url: string) => {
      if (url.toString().includes("/api/approvals/request-update")) return jsonResponse({});
      return jsonResponse({ success: true, message: "単価設定を更新しました" });
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as React.SyntheticEvent);
    });

    const calls = fetchSpy.mock.calls.map(([url, init]) => ({ url: url.toString(), method: init?.method, body: init?.body }));
    expect(calls[0]).toMatchObject({ url: expect.stringContaining("/api/product-prices/PRICE-1"), method: "PUT" });
    expect(JSON.parse(calls[0].body as string)).toMatchObject({ status: "temporary", itemId: "ITEM-1", unitPrice: 100 });
    expect(calls[1]).toMatchObject({ url: expect.stringContaining("/api/approvals/request-update"), method: "POST" });
    expect(JSON.parse(calls[1].body as string)).toMatchObject({ targetId: "PRICE-1", requestType: "UPDATE" });
    expect(calls.some((c) => c.url.includes("/api/product-prices/register"))).toBe(false);
    expect(result.current.message).toBe("単価設定の変更承認をワークフローへ申請しました(承認待ちロック)");
  });

  it("新規の行の登録(承認無効)は POST /api/product-prices/register を呼び、PUT は呼ばない", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations(defaultProps()));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    fetchSpy.mockClear();
    fetchSpy.mockImplementation(async () => jsonResponse({ id: "PRICE-NEW" }));
    act(() => {
      result.current.handleInputChange("minQuantity", 10);
      result.current.handleInputChange("unitPrice", 1000);
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as React.SyntheticEvent);
    });

    // 保存のあとの一覧の再取得(GET)は除く
    const writes = fetchSpy.mock.calls.filter(([, init]) => init?.method !== undefined);
    expect(writes).toHaveLength(1);
    expect(writes[0][0].toString()).toContain("/api/product-prices/register");
    expect(writes[0][1]?.method).toBe("POST");
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });

  it("更新の権限だけのユーザーも既存行を編集・保存できる(PUT を呼ぶ)", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations({ ...defaultProps(), canCreate: false }));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    act(() => result.current.handleEditSelect(suspendTarget));
    fetchSpy.mockClear();
    fetchSpy.mockImplementation(async () => jsonResponse({ success: true, message: "単価設定を更新しました" }));

    let submitResult: boolean | undefined;
    await act(async () => {
      submitResult = await result.current.handleSubmit({ preventDefault: () => {} } as React.SyntheticEvent);
    });

    expect(submitResult).toBe(true);
    expect(fetchSpy.mock.calls[0][0].toString()).toContain("/api/product-prices/PRICE-1");
    expect(fetchSpy.mock.calls[0][1]?.method).toBe("PUT");
  });

  it("登録の権限だけのユーザーは既存行を保存できず、何も送信しない", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations({ ...defaultProps(), canUpdate: false }));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    act(() => result.current.handleEditSelect(suspendTarget));
    fetchSpy.mockClear();

    let submitResult: boolean | undefined;
    await act(async () => {
      submitResult = await result.current.handleSubmit({ preventDefault: () => {} } as React.SyntheticEvent);
    });

    expect(submitResult).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("登録の権限だけのユーザーもCSV取込でbulk-registerをPOSTで呼べる(更新の権限は不要)", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations({ ...defaultProps(), canUpdate: false }));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    fetchSpy.mockClear();
    fetchSpy.mockImplementation(async () => jsonResponse({ message: "取込が完了しました" }));

    await act(async () => {
      await result.current.handleImportCsvFile(new File(["a"], "prices.csv", { type: "text/csv" }));
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/api/product-prices/bulk-register"),
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.current.message).toBe("取込が完了しました");
  });

  it("登録の権限が無ければCSV取込でも何も送信しない", async () => {
    const fetchSpy = vi.fn();
    mockLookups(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePriceOperations({ ...defaultProps(), canCreate: false }));
    await waitFor(() => expect(result.current.items.length).toBe(1));

    fetchSpy.mockClear();
    await act(async () => {
      await result.current.handleImportCsvFile(new File(["a"], "prices.csv", { type: "text/csv" }));
    });

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
