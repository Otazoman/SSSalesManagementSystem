import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act, type RenderHookOptions } from "@testing-library/react";
import { useReceiptInstructionHistory } from "./useReceiptInstructionHistory";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const renderHook = <P, R>(callback: (props: P) => R, options?: RenderHookOptions<P>) =>
  rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

// TSK-019: useReceiptInstructionHistory のテスト(有効化前は一覧を取らない・状態/作成者の条件をクエリとCSVURLへ載せる・条件クリア・作成者候補の取得)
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
  return fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/receipt-instructions"));
}

describe("useReceiptInstructionHistory", () => {
  it("enabled=false の間は入荷指示の一覧を取得しない(作成者候補は読む)", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input) === "/api/users" ? json([{ id: "U1", employeeNumber: "E001", name: "山田" }]) : json([]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useReceiptInstructionHistory(false));
    await waitFor(() => expect(result.current.users).toHaveLength(1));
    expect(instructionCalls(fetchMock)).toEqual([]);
  });

  it("状態と作成者の条件をクエリとCSVのURLに載せる", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useReceiptInstructionHistory(true));
    await waitFor(() => expect(instructionCalls(fetchMock)).toContain("/api/receipt-instructions?page=1&limit=50"));

    act(() => {
      result.current.setStatus("PENDING");
      result.current.setCreatedBy("E001");
    });
    await waitFor(() =>
      expect(instructionCalls(fetchMock)).toContain("/api/receipt-instructions?status=PENDING&createdBy=E001&page=1&limit=50"),
    );
    expect(result.current.csvDownloadUrl).toBe(
      "/api/receipt-instructions/csv-download?status=PENDING&createdBy=E001",
    );
  });

  it("日付範囲は startDate / endDate としてクエリに載る", async () => {
    const fetchMock = vi.fn(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useReceiptInstructionHistory(true));
    await waitFor(() => expect(instructionCalls(fetchMock)).toContain("/api/receipt-instructions?page=1&limit=50"));
    act(() => {
      result.current.setDateFrom("2026-11-01");
      result.current.setDateTo("2026-11-30");
    });
    await waitFor(() =>
      expect(instructionCalls(fetchMock)).toContain(
        "/api/receipt-instructions?startDate=2026-11-01&endDate=2026-11-30&page=1&limit=50",
      ),
    );
  });

  it("clearFilters で全条件を空に戻す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([])));
    const { result } = renderHook(() => useReceiptInstructionHistory(false));
    act(() => {
      result.current.setStatus("PENDING");
      result.current.setDateFrom("2026-11-01");
      result.current.setDateTo("2026-11-30");
      result.current.setCreatedBy("E001");
    });
    act(() => result.current.clearFilters());
    expect(result.current.status).toBe("");
    expect(result.current.dateFrom).toBe("");
    expect(result.current.dateTo).toBe("");
    expect(result.current.createdBy).toBe("");
  });
});
