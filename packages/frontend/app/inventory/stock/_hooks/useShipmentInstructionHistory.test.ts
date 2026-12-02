import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act, type RenderHookOptions } from "@testing-library/react";
import { useShipmentInstructionHistory } from "./useShipmentInstructionHistory";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const renderHook = <P, R>(callback: (props: P) => R, options?: RenderHookOptions<P>) =>
  rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

// TSK-019: useShipmentInstructionHistory のテスト(有効化前は一覧を取らない・状態の条件をクエリとCSVURLへ載せる・取得結果の取り込み・作成者候補の取得失敗でも続行)
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function instructionCalls(fetchMock: { mock: { calls: unknown[][] } }) {
  return fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/shipment-instructions"));
}

describe("useShipmentInstructionHistory", () => {
  it("enabled=false の間は出荷指示の一覧を取得しない", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useShipmentInstructionHistory(false, false));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(instructionCalls(fetchMock)).toEqual([]);
  });

  it("状態の条件をクエリとCSVのURLに載せる", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useShipmentInstructionHistory(false, true));
    await waitFor(() => expect(instructionCalls(fetchMock)).toContain("/api/shipment-instructions"));

    act(() => result.current.setStatus("PENDING"));
    await waitFor(() =>
      expect(instructionCalls(fetchMock)).toContain("/api/shipment-instructions?status=PENDING"),
    );
    expect(result.current.csvDownloadUrl).toBe("/api/shipment-instructions/csv-download?status=PENDING");
  });

  it("取得結果を instructions に入れる", async () => {
    const record = {
      id: "SI-1",
      partnerId: "P1",
      warehouseId: "WH-1",
      instructedShipDate: "2026-12-01",
      status: "PENDING",
      memo: null,
      instructionDocumentR2Path: null,
      createdBy: "E001",
      createdAt: "2026-11-20T00:00:00.000Z",
      salesOrderId: null,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).startsWith("/api/shipment-instructions") ? json([record]) : json([]),
      ),
    );
    const { result } = renderHook(() => useShipmentInstructionHistory(false, true));
    await waitFor(() => expect(result.current.instructions.map((i) => i.id)).toEqual(["SI-1"]));
  });

  it("作成者候補の取得に失敗しても例外にならず、一覧は空のまま続行する", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "エラー" }, 500)));
    const { result } = renderHook(() => useShipmentInstructionHistory(false, false));
    await waitFor(() => expect(result.current.users).toEqual([]));
    expect(result.current.instructions).toEqual([]);
  });
});
