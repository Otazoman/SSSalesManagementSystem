// PERF-14: 進捗 CSV の 400(件数超過)は、サーバーの案内文を csvError に出す(useCsvDownload は実物を使う)
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, waitFor, act } from "@testing-library/react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { useProgress } from "./useProgress";

const renderHook: typeof rtlRenderHook = (callback, options) => rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });

vi.mock("../../_shared/hooks/use-api-fetch", () => ({
  apiFetch: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 30, nextOffset: null })),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("useProgress(CSVの件数超過)", () => {
  it("CSVが400なら、サーバーの message を csvError に出す(error には出さない)", async () => {
    const message = "件数が多すぎます。条件を絞ってください(上限 1,000 行)";
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () =>
      new Response(JSON.stringify({ success: false, message }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useProgress(true));

    await act(async () => {
      await result.current.exportCsv();
    });

    await waitFor(() => expect(result.current.csvError).toBe(message));
    expect(String(fetchSpy.mock.calls[0][0])).toContain("/api/progress/csv-download");
    expect(result.current.error).toBe("");
    expect(result.current.csvDownloading).toBe(false);
  });
});
