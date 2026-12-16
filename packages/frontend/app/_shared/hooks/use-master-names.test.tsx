import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../data/swr-test-wrapper";
import { normalizeNameIds, useLocationNames, usePartnerNames, useProductNames, useUserNames } from "./use-master-names";
import { chunkMasterIds, resetMasterRowBatchForTests } from "./master-row-batch";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

function requestedIds(spy: ReturnType<typeof vi.fn>): string[][] {
  return spy.mock.calls.map((c) => {
    const url = new URL(String(c[0]), "http://localhost");
    return (url.searchParams.get("ids") ?? "").split(",");
  });
}

describe("normalizeNameIds / chunkMasterIds", () => {
  it("空と重複を除き、並びを揃える", () => {
    expect(normalizeNameIds(["B", "", null, "A", "B", undefined])).toEqual(["A", "B"]);
  });

  it("件数の上限ごとに分ける", () => {
    const ids = Array.from({ length: 450 }, (_, i) => `X${i}`);
    expect(chunkMasterIds(ids).map((c) => c.length)).toEqual([200, 200, 50]);
    expect(chunkMasterIds([])).toEqual([]);
  });
});

describe("useProductNames", () => {
  it("画面に出ている id だけを by-ids で読み、名前を引ける(id のままの値は名前が無い時の表示)", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => jsonResponse([{ id: "A", name: "品目A" }, { id: "B", name: "品目B" }]));
    vi.stubGlobal("fetch", fetchSpy);
    const ids = ["B", "A", "A", ""];
    const { result } = renderHook(() => useProductNames(ids), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current("A")).toBe("品目A"));
    expect(result.current("B")).toBe("品目B");
    expect(result.current("")).toBe("");
    expect(result.current(null)).toBe("");
    expect(requestedIds(fetchSpy)).toEqual([["A", "B"]]);
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/^\/api\/products\/by-ids\?ids=/);
  });

  it("読めていない id は id をそのまま返す", async () => {
    vi.stubGlobal("fetch", vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => jsonResponse([])));
    const { result } = renderHook(() => useProductNames(["NOPE"]), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current("NOPE")).toBe("NOPE"));
  });

  it("200件を超える id は、200件ずつに分けて読む", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const ids = (new URL(String(input), "http://localhost").searchParams.get("ids") ?? "").split(",");
      return jsonResponse(ids.map((id) => ({ id, name: `名前${id}` })));
    });
    vi.stubGlobal("fetch", fetchSpy);
    const ids = Array.from({ length: 250 }, (_, i) => `ITEM-${String(i).padStart(3, "0")}`);
    const { result } = renderHook(() => useProductNames(ids), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current("ITEM-249")).toBe("名前ITEM-249"));
    const requested = requestedIds(fetchSpy);
    expect(requested.map((r) => r.length)).toEqual([200, 50]);
    expect(requested.flat().sort()).toEqual([...ids].sort());
    expect(result.current("ITEM-000")).toBe("名前ITEM-000");
  });
});

describe("usePartnerNames", () => {
  it("取引先の by-ids を読み、取引先名を引ける", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => jsonResponse([{ id: "C-1", name: "得意先1" }]));
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePartnerNames(["C-1"]), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current("C-1")).toBe("得意先1"));
    expect(String(fetchSpy.mock.calls[0][0])).toBe("/api/partners/by-ids?ids=C-1");
  });
});

describe("useLocationNames", () => {
  it("ロケーションの by-ids を読み、名前を引ける。読めない id は id のまま", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => jsonResponse([{ id: "A-01", name: "棚A" }]));
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useLocationNames(["A-01", "NOPE", ""]), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current("A-01")).toBe("棚A"));
    expect(result.current("NOPE")).toBe("NOPE");
    expect(result.current("")).toBe("");
    expect(String(fetchSpy.mock.calls[0][0])).toBe("/api/locations/by-ids?ids=A-01,NOPE");
  });
});

describe("useUserNames", () => {
  it("従業員番号で by-ids を読み、氏名(displayUserName と同じ表示)を引ける", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () =>
      jsonResponse([
        { id: "U-1", employeeNumber: "E001", name: "在庫太郎" },
        { id: "U-2", employeeNumber: "E002", name: "" },
      ]),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useUserNames(["E001", "E002", "E404", ""]), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current("E001")).toBe("在庫太郎"));
    // 名前が空の時・読めない時は従業員番号のまま
    expect(result.current("E002")).toBe("E002");
    expect(result.current("E404")).toBe("E404");
    expect(result.current("")).toBe("");
    expect(result.current(null)).toBe("");
    expect(String(fetchSpy.mock.calls[0][0])).toBe("/api/users/by-ids?ids=E001,E002,E404");
  });

  it("読み込み済みの従業員番号は読まず、新しい分だけを読む", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async (input) => {
      const ids = (new URL(String(input), "http://localhost").searchParams.get("ids") ?? "").split(",");
      return jsonResponse(ids.map((employeeNumber) => ({ id: `U-${employeeNumber}`, employeeNumber, name: `氏名${employeeNumber}` })));
    });
    vi.stubGlobal("fetch", fetchSpy);
    const { result, rerender } = renderHook(({ ids }) => useUserNames(ids), {
      wrapper: SwrTestWrapper,
      initialProps: { ids: ["E001"] as string[] },
    });
    await waitFor(() => expect(result.current("E001")).toBe("氏名E001"));

    rerender({ ids: ["E001", "E003"] });
    await waitFor(() => expect(result.current("E003")).toBe("氏名E003"));
    expect(requestedIds(fetchSpy)).toEqual([["E001"], ["E003"]]);
  });
});
