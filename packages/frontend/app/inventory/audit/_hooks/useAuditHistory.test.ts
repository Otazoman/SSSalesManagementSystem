import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act, type RenderHookOptions } from "@testing-library/react";
import { useAuditHistory } from "./useAuditHistory";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const renderHook = <P, R>(callback: (props: P) => R, options?: RenderHookOptions<P>) =>
  rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

// TSK-019: useAuditHistory のテスト(絞り込み条件のクエリ化・有効化前は一覧を取らない・マスタ取得失敗でも一覧は続行・条件クリア)
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function auditCalls(fetchMock: { mock: { calls: unknown[][] } }) {
  return fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/stock-audits"));
}

describe("useAuditHistory", () => {
  it("enabled=false の間は棚卸一覧を取得しない(マスタは読む)", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useAuditHistory(false, false));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(auditCalls(fetchMock)).toEqual([]);
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls).toContain("/api/users");
    expect(urls).toContain("/api/products");
    expect(urls).toContain("/api/locations?status=active");
  });

  it("有効化されると条件なしの一覧URLで取得し、結果を audits に入れる", async () => {
    const audit = {
      id: "A1",
      itemId: "ITEM-1",
      warehouseId: "WH-1",
      locationId: "LOC-1",
      lotNumber: "NONE",
      accountCode: "ACC-1",
      qualityStatus: "NORMAL",
      theoreticalQuantity: 10,
      countedQuantity: 9,
      differenceQuantity: -1,
      status: "CONFIRMED",
      memo: null,
      createdBy: "E001",
      createdAt: "2026-11-01T00:00:00.000Z",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith("/api/stock-audits")) return json([audit]);
        return json([]);
      }),
    );
    const { result } = renderHook(() => useAuditHistory(false, true));
    await waitFor(() => expect(result.current.audits.map((a) => a.id)).toEqual(["A1"]));
    expect(result.current.csvDownloadUrl).toBe("/api/stock-audits/csv-download");
  });

  it("絞り込み条件はクエリに載り、CSV の URL にも同じ条件が付く", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useAuditHistory(false, true));
    await waitFor(() => expect(auditCalls(fetchMock).length).toBeGreaterThan(0));

    act(() => {
      result.current.setStatus("CONFIRMED");
      result.current.setDateFrom("2026-11-01");
      result.current.setItemId("ITEM-1");
    });
    await waitFor(() =>
      expect(auditCalls(fetchMock)).toContain(
        "/api/stock-audits?status=CONFIRMED&startDate=2026-11-01&itemId=ITEM-1",
      ),
    );
    expect(result.current.csvDownloadUrl).toBe(
      "/api/stock-audits/csv-download?status=CONFIRMED&startDate=2026-11-01&itemId=ITEM-1",
    );
  });

  it("clearFilters で全ての検索条件を空に戻す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([])));
    const { result } = renderHook(() => useAuditHistory(false, false));
    act(() => {
      result.current.setStatus("CONFIRMED");
      result.current.setCreatedBy("E001");
      result.current.setLocationId("LOC-1");
    });
    act(() => result.current.clearFilters());
    expect(result.current.status).toBe("");
    expect(result.current.createdBy).toBe("");
    expect(result.current.locationId).toBe("");
  });

  it("マスタの取得に失敗しても例外にならず、選択肢が空のまま", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "エラー" }, 500)));
    const { result } = renderHook(() => useAuditHistory(false, false));
    await waitFor(() => expect(result.current.users).toEqual([]));
    expect(result.current.items).toEqual([]);
    expect(result.current.locations).toEqual([]);
  });
});
