import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useStockAuditForm, type AuditEditTarget } from "./useStockAuditForm";
import type { AuditRecord } from "../_types";
import { byIdsBody, byScanCodeBody } from "../../_test-support/master-lookup-fixtures";

// TSK-019: useStockAuditForm のテスト(ロケーション選択時の品目自動選択・理論数との差・未入力/未選択のエラー・新規登録と修正再申請の送信先・成功時のコールバック)
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const locations = [
  { id: "LOC-1", warehouseId: "WH-1", name: "A-01", status: "active" },
  { id: "LOC-2", warehouseId: "WH-1", name: "A-02", status: "active" },
];
const products = [
  { id: "ITEM-1", name: "ボルトA", productBarcode: null, accountCode: "ACC-1", baseUnitCode: "PCS", status: "active" },
  { id: "ITEM-2", name: "ナットB", productBarcode: null, accountCode: "ACC-2", baseUnitCode: "PCS", status: "active" },
];
// LOC-1 には在庫1件(品目は自動選択される)、LOC-2 には在庫2件(自動選択されない)
const stocks = [
  {
    id: "S1",
    itemId: "ITEM-1",
    itemName: "ボルトA",
    warehouseId: "WH-1",
    warehouseName: "本社倉庫",
    locationId: "LOC-1",
    locationName: "A-01",
    lotNumber: "LOT-1",
    accountCode: "ACC-1",
    qualityStatus: "NORMAL",
    quantity: 10,
    updatedAt: "2026-11-01T00:00:00.000Z",
  },
  {
    id: "S2",
    itemId: "ITEM-1",
    itemName: "ボルトA",
    warehouseId: "WH-1",
    warehouseName: "本社倉庫",
    locationId: "LOC-2",
    locationName: "A-02",
    lotNumber: "NONE",
    accountCode: "ACC-1",
    qualityStatus: "NORMAL",
    quantity: 4,
    updatedAt: "2026-11-01T00:00:00.000Z",
  },
  {
    id: "S3",
    itemId: "ITEM-2",
    itemName: "ナットB",
    warehouseId: "WH-1",
    warehouseName: "本社倉庫",
    locationId: "LOC-2",
    locationName: "A-02",
    lotNumber: "NONE",
    accountCode: "ACC-2",
    qualityStatus: "NORMAL",
    quantity: 7,
    updatedAt: "2026-11-01T00:00:00.000Z",
  },
];

function routeFetch(submitResponse?: Response) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST" || init?.method === "PUT") return submitResponse ?? json({ message: "棚卸を登録しました" });
    // ロケーションは全件を読まず、id(by-ids)で1件ずつ引く(PERF-15)
    if (url.startsWith("/api/locations/by-ids")) return json(byIdsBody(locations, url));
    if (url.startsWith("/api/locations")) return json([]);
    if (url.startsWith("/api/warehouses")) return json([]);
    // 品目は全件を読まず、id(by-ids)と読み取りコード(by-scan-code)で1件ずつ引く(PERF-13)
    if (url.startsWith("/api/products/by-ids")) return json(byIdsBody(products, url));
    if (url.startsWith("/api/products/by-scan-code")) return json(byScanCodeBody(products, url));
    if (url.startsWith("/api/stocks")) return json(stocks);
    return json([]);
  });
}

async function renderLoaded(onSuccess = vi.fn(), editTarget?: AuditEditTarget | null) {
  const hook = renderHook(() => useStockAuditForm(onSuccess, editTarget ?? null));
  // 在庫の読み込み(ロケーションを選んだ時の品目の自動選択に使う)を待つ
  await waitFor(() => expect(hook.result.current.stocksAtLocation("LOC-1")).toHaveLength(1));
  return { ...hook, onSuccess };
}

// スキャン・選択と同じ手順: ロケーションを id で読み、選ぶ(PERF-15: 読み込みは非同期)
async function pickLocation(result: { current: ReturnType<typeof useStockAuditForm> }, id: string) {
  await act(async () => {
    result.current.setSelectedLocation(await result.current.findLocationById(id));
  });
}

describe("useStockAuditForm", () => {
  // PERF-15: ロケーションは全件を読まない。スキャン・選択のたびに id で1件読む(有効なものだけ)
  it("ロケーションの一覧は読まず、id で1件読んで有効なものだけを返す", async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { result } = await renderLoaded();
    expect(fetchMock.mock.calls.some((c) => String(c[0]) === "/api/locations" || String(c[0]).startsWith("/api/locations?"))).toBe(false);
    expect(Object.keys(result.current)).not.toContain("locations");
    expect(await result.current.findLocationById("LOC-1")).toMatchObject({ id: "LOC-1", warehouseId: "WH-1" });
    expect(await result.current.findLocationById("LOC-X")).toBeNull();
  });

  it("在庫が1件だけのロケーションを選ぶと品目が自動選択され、理論数と差異を計算する", async () => {
    vi.stubGlobal("fetch", routeFetch());
    const { result } = await renderLoaded();

    await pickLocation(result, "LOC-1");
    await waitFor(() => expect(result.current.selectedProduct?.id).toBe("ITEM-1"));
    expect(result.current.theoreticalQuantity).toBe(10);

    act(() => result.current.setCountedQuantity("8"));
    expect(result.current.differenceQuantity).toBe(-2);
  });

  it("在庫が複数あるロケーションでは品目を自動選択しない", async () => {
    vi.stubGlobal("fetch", routeFetch());
    const { result } = await renderLoaded();
    await pickLocation(result, "LOC-2");
    expect(result.current.selectedProduct).toBeNull();
    expect(result.current.theoreticalQuantity).toBeNull();
  });

  it("ロケーション未選択で送信すると、APIを呼ばずにエラーを出す", async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { result, onSuccess } = await renderLoaded();
    await act(async () => {
      await result.current.submit();
    });
    expect(result.current.error).toBe("ロケーションを選択してください");
    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === "POST")).toBe(false);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("実棚数量が負数なら送信せずにエラーを出す", async () => {
    vi.stubGlobal("fetch", routeFetch());
    const { result } = await renderLoaded();
    await pickLocation(result, "LOC-1");
    await waitFor(() => expect(result.current.selectedProduct?.id).toBe("ITEM-1"));
    act(() => result.current.setCountedQuantity("-1"));
    await act(async () => {
      await result.current.submit();
    });
    expect(result.current.error).toBe("実棚数量は0以上の数値で入力してください");
  });

  it("新規登録は register へPOSTし、成功時に onSuccess を呼んで入力を初期化する", async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { result, onSuccess } = await renderLoaded();
    await pickLocation(result, "LOC-1");
    await waitFor(() => expect(result.current.selectedProduct?.id).toBe("ITEM-1"));
    act(() => result.current.setCountedQuantity("9"));
    act(() => result.current.setMemo("  月次棚卸  "));

    await act(async () => {
      await result.current.submit();
    });

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("棚卸を登録しました"));
    const postCall = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST");
    expect(String(postCall?.[0])).toBe("/api/stock-audits/register");
    const body = JSON.parse(String((postCall?.[1] as RequestInit).body));
    expect(body).toMatchObject({
      itemId: "ITEM-1",
      warehouseId: "WH-1",
      locationId: "LOC-1",
      lotNumber: "LOT-1",
      qualityStatus: "NORMAL",
      countedQuantity: 9,
      memo: "月次棚卸",
    });
    expect(result.current.selectedLocation).toBeNull();
    expect(result.current.countedQuantity).toBe("");
    expect(result.current.memo).toBe("");
  });

  it("APIがエラーを返したらそのmessageを error に入れ、onSuccess は呼ばない", async () => {
    vi.stubGlobal("fetch", routeFetch(json({ message: "承認ルートが見つかりません" }, 400)));
    const { result, onSuccess } = await renderLoaded();
    await pickLocation(result, "LOC-1");
    await waitFor(() => expect(result.current.selectedProduct?.id).toBe("ITEM-1"));
    act(() => result.current.setCountedQuantity("9"));
    await act(async () => {
      await result.current.submit();
    });
    expect(result.current.error).toBe("承認ルートが見つかりません");
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("修正再申請(editTarget)では元の値を復元し、PUTで auditId のURLへ送る", async () => {
    const audit: AuditRecord = { currentApprovalLayer: 1, approvalFlowId: null, qrCodeKey: null,
      id: "A1",
      itemId: "ITEM-2",
      warehouseId: "WH-1",
      locationId: "LOC-2",
      lotNumber: "NONE",
      accountCode: "ACC-2",
      qualityStatus: "NORMAL",
      theoreticalQuantity: 7,
      countedQuantity: 6,
      differenceQuantity: -1,
      status: "REMANDED",
      memo: "前回メモ",
      createdBy: "E001",
      createdAt: "2026-11-20T00:00:00.000Z",
    };
    const fetchMock = routeFetch(json({ message: "再申請しました" }));
    vi.stubGlobal("fetch", fetchMock);
    const { result, onSuccess } = await renderLoaded(vi.fn(), { auditId: "A1", audit });
    await waitFor(() => expect(result.current.selectedProduct?.id).toBe("ITEM-2"));
    await waitFor(() => expect(result.current.selectedLocation?.id).toBe("LOC-2"));
    expect(result.current.countedQuantity).toBe("6");
    expect(result.current.memo).toBe("前回メモ");

    await act(async () => {
      await result.current.submit();
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("再申請しました"));
    const putCall = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "PUT");
    expect(String(putCall?.[0])).toBe("/api/stock-audits/A1");
  });
});
