// TSK-019: useJournalExport のテスト(空の条件を除いたCSV出力クエリの組み立て・条件クリア)
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const mockDownload = vi.fn();
vi.mock("../../../_shared/hooks/use-csv-download", () => ({
  useCsvDownload: () => ({ download: mockDownload, downloading: false }),
}));

async function importHook() {
  const mod = await import("./useJournalExport");
  return mod.useJournalExport;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("useJournalExport", () => {
  it("初期状態は条件なしで、CSV出力は条件のクエリを付けずに呼ぶ", async () => {
    const useJournalExport = await importHook();
    const { result } = renderHook(() => useJournalExport());

    await act(async () => {
      await result.current.handleDownload();
    });

    expect(mockDownload).toHaveBeenCalledWith("/api/journal-export/csv-download?");
  });

  it("値が入っている条件だけをクエリに含める", async () => {
    const useJournalExport = await importHook();
    const { result } = renderHook(() => useJournalExport());

    act(() => {
      result.current.setFilters({
        sourceType: "sales_order",
        eventType: "",
        startDate: "2026-09-01",
        endDate: "",
        onlyOriginal: "true",
      });
    });
    await act(async () => {
      await result.current.handleDownload();
    });

    const url = String(mockDownload.mock.calls[0][0]);
    expect(url).toBe(
      "/api/journal-export/csv-download?sourceType=sales_order&startDate=2026-09-01&onlyOriginal=true",
    );
  });

  it("handleClearで条件を初期値に戻す", async () => {
    const useJournalExport = await importHook();
    const { result } = renderHook(() => useJournalExport());

    act(() => {
      result.current.setFilters((prev) => ({ ...prev, eventType: "SALES" }));
    });
    expect(result.current.filters.eventType).toBe("SALES");

    act(() => result.current.handleClear());

    expect(result.current.filters).toEqual({
      sourceType: "",
      eventType: "",
      startDate: "",
      endDate: "",
      onlyOriginal: "",
    });
  });
});
