// TSK-019: useJournalExportFormat のテスト(取得・列の並び替え/出力切替/見出し変更・1行形式と組形式の切替・保存)
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

const mockApiFetch = vi.fn();
vi.mock("../../../_shared/hooks/use-api-fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

async function importHook() {
  const mod = await import("./useJournalExportFormat");
  return mod.useJournalExportFormat;
}

function formatFixture(overrides: Record<string, unknown> = {}) {
  return {
    layout: "LINE",
    delimiter: ",",
    dateFormat: "YYYY/MM/DD",
    includeHeaderRow: true,
    columns: [
      { key: "side", label: "借方貸方", enabled: true },
      { key: "accountCode", label: "科目コード", enabled: true },
      { key: "debitAccountCode", label: "借方科目", enabled: false },
      { key: "entryDate", label: "計上日", enabled: true },
    ],
    ...overrides,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("useJournalExportFormat(取得)", () => {
  it("enabledがfalseの間は取得しない", async () => {
    const useJournalExportFormat = await importHook();

    const { result } = renderHook(() => useJournalExportFormat(false), { wrapper: SwrTestWrapper });

    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(result.current.format).toBeNull();
  });

  it("enabledになると設定を取得し、読込中を解除する", async () => {
    mockApiFetch.mockResolvedValue(formatFixture());
    const useJournalExportFormat = await importHook();

    const { result } = renderHook(() => useJournalExportFormat(true), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApiFetch).toHaveBeenCalledWith("/api/journal-export-format");
    expect(result.current.format?.columns).toHaveLength(4);
  });

  it("取得に失敗するとerrorに入る", async () => {
    mockApiFetch.mockRejectedValue(new Error("取得できません"));
    const useJournalExportFormat = await importHook();

    const { result } = renderHook(() => useJournalExportFormat(true), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.error).toBe("取得できません"));
    expect(result.current.loading).toBe(false);
  });
});

describe("useJournalExportFormat(列の編集)", () => {
  async function setup() {
    mockApiFetch.mockResolvedValue(formatFixture());
    const useJournalExportFormat = await importHook();
    const hook = renderHook(() => useJournalExportFormat(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(hook.result.current.format).not.toBeNull());
    return hook;
  }

  it("moveColumnは隣と入れ替え、範囲外の移動は無視する", async () => {
    const { result } = await setup();

    act(() => result.current.moveColumn(0, 1));
    expect(result.current.format?.columns.map((c) => c.key)).toEqual([
      "accountCode",
      "side",
      "debitAccountCode",
      "entryDate",
    ]);

    act(() => result.current.moveColumn(0, -1));
    expect(result.current.format?.columns[0].key).toBe("accountCode");
  });

  it("toggleColumnは指定した列の出力有無だけを変える", async () => {
    const { result } = await setup();

    act(() => result.current.toggleColumn("debitAccountCode", true));
    const col = result.current.format?.columns.find((c) => c.key === "debitAccountCode");
    expect(col?.enabled).toBe(true);
    expect(result.current.format?.columns.find((c) => c.key === "side")?.enabled).toBe(true);
  });

  it("relabelColumnは指定した列の見出し名だけを変える", async () => {
    const { result } = await setup();

    act(() => result.current.relabelColumn("entryDate", "日付"));
    expect(result.current.format?.columns.find((c) => c.key === "entryDate")?.label).toBe("日付");
  });

  it("setLayoutをPAIRにすると組の列を出力し、1行用の列を出力しなくする", async () => {
    const { result } = await setup();

    act(() => result.current.setLayout("PAIR"));

    expect(result.current.format?.layout).toBe("PAIR");
    const byKey = Object.fromEntries(result.current.format!.columns.map((c) => [c.key, c.enabled]));
    expect(byKey.debitAccountCode).toBe(true);
    expect(byKey.side).toBe(false);
    expect(byKey.accountCode).toBe(false);
    // 形式に関係ない列(計上日)は変えない
    expect(byKey.entryDate).toBe(true);
  });

  it("delimiter・dateFormat・includeHeaderRowは対応する値だけを変える", async () => {
    const { result } = await setup();

    act(() => {
      result.current.setDelimiter("\t");
      result.current.setDateFormat("YYYY-MM-DD");
      result.current.setIncludeHeaderRow(false);
    });

    expect(result.current.format?.delimiter).toBe("\t");
    expect(result.current.format?.dateFormat).toBe("YYYY-MM-DD");
    expect(result.current.format?.includeHeaderRow).toBe(false);
  });
});

describe("useJournalExportFormat(保存)", () => {
  it("保存はPUTで現在の設定全体を送り、成功メッセージを出す", async () => {
    mockApiFetch.mockResolvedValue(formatFixture());
    const useJournalExportFormat = await importHook();
    const { result } = renderHook(() => useJournalExportFormat(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.format).not.toBeNull());

    act(() => result.current.setDelimiter("\t"));
    mockApiFetch.mockResolvedValueOnce({});
    await act(async () => {
      await result.current.save();
    });

    const [url, options] = mockApiFetch.mock.calls[mockApiFetch.mock.calls.length - 1];
    expect(url).toBe("/api/journal-export-format");
    expect(options).toMatchObject({ method: "PUT" });
    expect((options as { json: { delimiter: string } }).json.delimiter).toBe("\t");
    expect(result.current.message).toBe("保存しました");
    expect(result.current.saving).toBe(false);
  });

  it("保存に失敗したらerrorを出し、成功メッセージは出さない", async () => {
    mockApiFetch.mockResolvedValue(formatFixture());
    const useJournalExportFormat = await importHook();
    const { result } = renderHook(() => useJournalExportFormat(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.format).not.toBeNull());

    mockApiFetch.mockRejectedValueOnce(new Error("保存できません"));
    await act(async () => {
      await result.current.save();
    });

    expect(result.current.error).toBe("保存できません");
    expect(result.current.message).toBe("");
  });
});
