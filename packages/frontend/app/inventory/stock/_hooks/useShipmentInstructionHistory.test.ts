import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act, type RenderHookOptions } from "@testing-library/react";
import { useShipmentInstructionHistory } from "./useShipmentInstructionHistory";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import {
  shipmentInstructionHeaderFixture,
  shipmentInstructionListFixture,
} from "../_test-support/shipment-instruction-api-fixtures";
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
  // PERF-15: 作成者は候補検索で選ぶため、ユーザーの一覧は読まない
  it("enabled=false の間は出荷指示の一覧を取得せず、ユーザーの一覧も読まない", () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useShipmentInstructionHistory(false));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(Object.keys(result.current)).not.toContain("users");
  });

  it("状態の条件をクエリとCSVのURLに載せる", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useShipmentInstructionHistory(true));
    await waitFor(() => expect(instructionCalls(fetchMock)).toContain("/api/shipment-instructions?page=1&limit=50"));

    act(() => result.current.setStatus("PENDING"));
    await waitFor(() =>
      expect(instructionCalls(fetchMock)).toContain("/api/shipment-instructions?status=PENDING&page=1&limit=50"),
    );
    expect(result.current.csvDownloadUrl).toBe("/api/shipment-instructions/csv-download?status=PENDING");
  });

  it("取得結果を instructions に入れる", async () => {
    const record = shipmentInstructionHeaderFixture({
      id: "SI-1",
      status: "PENDING",
      createdBy: "E001",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).startsWith("/api/shipment-instructions") ? json(shipmentInstructionListFixture([record])) : json([]),
      ),
    );
    const { result } = renderHook(() => useShipmentInstructionHistory(true));
    await waitFor(() => expect(result.current.instructions.map((i) => i.id)).toEqual(["SI-1"]));
  });

  it("一覧の取得に失敗しても例外にならず、一覧は空のまま続行する(作成者の一覧は読まない)", async () => {
    const fetchMock = vi.fn(async () => json({ message: "エラー" }, 500));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useShipmentInstructionHistory(true));
    await waitFor(() => expect(instructionCalls(fetchMock).length).toBeGreaterThan(0));
    expect(fetchMock.mock.calls.map((c) => String((c as unknown[])[0])).some((u) => u.startsWith("/api/users"))).toBe(false);
    expect(result.current.instructions).toEqual([]);
  });
});
