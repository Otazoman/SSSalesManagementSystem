// TSK-019: useProgressStageOwners のテスト(工程ごとの担当設定の取得・種別変更時のクリア・未選択工程の保存拒否を確かめる)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { useProgressStageOwners, splitDeptRole } from "./useProgressStageOwners";
import { PROGRESS_STAGE_KEYS } from "../../../progress/_types";

const mockCsvDownload = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../../_shared/hooks/use-csv-download", () => ({
  useCsvDownload: () => ({ download: mockCsvDownload, downloading: false }),
}));

const mockImportCsv = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../../_shared/hooks/use-csv-import", () => ({
  useCsvImport: () => ({ importCsv: mockImportCsv, importing: false }),
}));

const [stageA, stageB] = PROGRESS_STAGE_KEYS;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubFetch(overrides: Record<string, unknown> = {}) {
  const responses: Record<string, unknown> = {
    "/api/progress/stage-owners": [
      { stageKey: stageA, assigneeType: "USER", assigneeRef: "E001" },
    ],
    "/api/users": [
      { employeeNumber: "E002", name: "山田", isActive: true },
      { employeeNumber: "E001", name: "佐藤", isActive: true },
      { employeeNumber: "E003", name: "退職者", isActive: false },
    ],
    "/api/roles": [{ id: "R1", name: "承認者" }],
    "/api/departments?filter=active_and_future": [{ surrogateId: "D1", id: "DEP1", name: "営業部" }],
    ...overrides,
  };
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") return jsonResponse({});
    const body = responses[url];
    return jsonResponse(body ?? []);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

beforeEach(() => {
  mockImportCsv.mockClear();
  mockCsvDownload.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("splitDeptRole", () => {
  it("部門surrogateIdとロールIDを「:」で分割する", () => {
    expect(splitDeptRole("D1:R1")).toEqual({ deptId: "D1", roleId: "R1" });
  });

  it("「:」が無い場合はロール無しとして扱う", () => {
    expect(splitDeptRole("D1")).toEqual({ deptId: "D1", roleId: "" });
  });
});

describe("useProgressStageOwners", () => {
  it("enabledがfalseの間は取得しない", () => {
    const fetchSpy = stubFetch();
    renderHook(() => useProgressStageOwners(false), { wrapper: SwrTestWrapper });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("保存済みの担当設定を工程ごとに反映し、退職者を除く社員一覧を社員番号順に並べる", async () => {
    stubFetch();
    const { result } = renderHook(() => useProgressStageOwners(true), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.settings[stageA]).toEqual({ type: "USER", ref: "E001" });
    expect(result.current.settings[stageB]).toEqual({ type: "", ref: "" });
    expect(result.current.employees.map((e) => e.employeeNumber)).toEqual(["E001", "E002"]);
    expect(result.current.roles).toEqual([{ id: "R1", name: "承認者" }]);
    expect(result.current.departments).toHaveLength(1);
  });

  it("取得に失敗した場合はerrorを設定する", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ message: "権限がありません" }, 403)));
    const { result } = renderHook(() => useProgressStageOwners(true), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.error).toBe("権限がありません"));
    expect(result.current.loading).toBe(false);
  });

  it("種別を変えると前の指定値はクリアされる", async () => {
    stubFetch();
    const { result } = renderHook(() => useProgressStageOwners(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.change(stageA, { type: "ROLE" }));
    expect(result.current.settings[stageA]).toEqual({ type: "ROLE", ref: "" });
  });

  it("同じ種別のまま参照だけを変えると種別は保持される", async () => {
    stubFetch();
    const { result } = renderHook(() => useProgressStageOwners(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.change(stageA, { ref: "E002" }));
    expect(result.current.settings[stageA]).toEqual({ type: "USER", ref: "E002" });
  });

  it("種別を選んだが担当が未選択の工程がある場合は保存せずエラーを出す", async () => {
    const fetchSpy = stubFetch();
    const { result } = renderHook(() => useProgressStageOwners(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.change(stageB, { type: "ROLE" }));
    await act(async () => {
      await result.current.save();
    });

    expect(result.current.error).toBe(
      "種別を選んだ工程は、担当者・ロール・部署+ロールのいずれかも選択してください",
    );
    expect(fetchSpy.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "PUT")).toBe(false);
  });

  it("保存は指定のある工程だけをPUTで送り、完了メッセージを出す", async () => {
    const fetchSpy = stubFetch();
    const { result } = renderHook(() => useProgressStageOwners(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.save();
    });

    const putCall = fetchSpy.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PUT");
    expect(putCall?.[0]).toBe("/api/progress/stage-owners");
    expect(JSON.parse((putCall?.[1] as RequestInit).body as string)).toEqual({
      owners: [{ stageKey: stageA, assigneeType: "USER", assigneeRef: "E001" }],
    });
    expect(result.current.message).toBe("工程ごとの既定担当を保存しました");
  });

  it("CSVダウンロードとCSV取込を各フックに委譲する", async () => {
    stubFetch();
    const { result } = renderHook(() => useProgressStageOwners(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.handleDownloadCsv();
    });
    expect(mockCsvDownload).toHaveBeenCalledWith("/api/progress/stage-owners/csv-download");

    const input = { target: { files: [] } } as unknown as React.ChangeEvent<HTMLInputElement>;
    await act(async () => {
      await result.current.handleImportCsv(input);
    });
    expect(mockImportCsv).toHaveBeenCalledWith("/api/progress/stage-owners/bulk-register", input);
  });
});
