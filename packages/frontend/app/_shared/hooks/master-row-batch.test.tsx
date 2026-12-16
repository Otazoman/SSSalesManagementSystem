import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, renderHook } from "@testing-library/react";
import { SwrTestWrapper } from "../data/swr-test-wrapper";
import { ProductSearchSelect } from "../ui/ProductSearchSelect";
import { PRODUCT_BY_IDS_PATH, useProductNames } from "./use-master-names";
import { requestMasterRowById, requestMasterRowsByIds, resetMasterRowBatchForTests } from "./master-row-batch";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** by-ids を、要求された id の行(名前つき)で答える fetch */
function mockByIds() {
  const spy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async (input) => {
    const ids = (new URL(String(input), "http://localhost").searchParams.get("ids") ?? "").split(",");
    return jsonResponse(ids.map((id) => ({ id, name: `名前${id}`, productBarcode: null, status: "active", baseUnitCode: "pcs", standardSalesPrice: 0, standardPurchasePrice: 0 })));
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

function byIdsCalls(spy: ReturnType<typeof mockByIds>): string[][] {
  return spy.mock.calls
    .map((c) => new URL(String(c[0]), "http://localhost"))
    .filter((u) => u.pathname === PRODUCT_BY_IDS_PATH)
    .map((u) => (u.searchParams.get("ids") ?? "").split(","));
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

/** 同じ画面に並んだ10個の欄(それぞれ違う初期値) */
function Tenfold({ offset = 0 }: { offset?: number }) {
  return (
    <>
      {Array.from({ length: 10 }, (_, i) => (
        <ProductSearchSelect key={i} id={`sel-${i}`} ariaLabel={`欄${i}`} value={`P-${i + offset}`} onChange={() => {}} />
      ))}
    </>
  );
}

describe("master-row-batch(by-ids の読み込みをまとめる)", () => {
  it("同じ画面の10個の欄の初期値は、1回の by-ids にまとめて読む", async () => {
    const spy = mockByIds();
    render(<Tenfold />, { wrapper: SwrTestWrapper });

    expect(await screen.findByDisplayValue("P-9 名前P-9")).toBeInTheDocument();
    expect(screen.getByDisplayValue("P-0 名前P-0")).toBeInTheDocument();
    const calls = byIdsCalls(spy);
    expect(calls).toHaveLength(1);
    expect(calls[0].sort()).toEqual(Array.from({ length: 10 }, (_, i) => `P-${i}`).sort());
  });

  it("キャッシュ済みの id は読まない(画面を開き直しても by-ids を増やさない)", async () => {
    const spy = mockByIds();
    const { unmount } = render(<Tenfold />, { wrapper: SwrTestWrapper });
    await screen.findByDisplayValue("P-9 名前P-9");
    unmount();
    expect(byIdsCalls(spy)).toHaveLength(1);

    render(<Tenfold />, { wrapper: SwrTestWrapper });
    expect(await screen.findByDisplayValue("P-3 名前P-3")).toBeInTheDocument();
    expect(byIdsCalls(spy)).toHaveLength(1);
  });

  it("名前の引き当ては、読み込み済みの id を読まず、新しい id だけを読む", async () => {
    const spy = mockByIds();
    const { result, rerender } = renderHook(({ ids }) => useProductNames(ids), {
      wrapper: SwrTestWrapper,
      initialProps: { ids: ["A-1", "A-2"] as string[] },
    });
    await waitFor(() => expect(result.current("A-1")).toBe("名前A-1"));
    expect(byIdsCalls(spy)).toEqual([["A-1", "A-2"]]);

    rerender({ ids: ["A-1", "A-2", "A-3"] });
    await waitFor(() => expect(result.current("A-3")).toBe("名前A-3"));
    expect(byIdsCalls(spy)).toEqual([["A-1", "A-2"], ["A-3"]]);
  });

  it("200件を超える id は、200件ずつに分けて読む", async () => {
    const spy = mockByIds();
    const ids = Array.from({ length: 250 }, (_, i) => `X-${i}`);
    const rows = await requestMasterRowsByIds<{ id: string; name: string }>(PRODUCT_BY_IDS_PATH, ids);

    expect(rows).toHaveLength(250);
    expect(byIdsCalls(spy).map((c) => c.length)).toEqual([200, 50]);
  });
});

describe("master-row-batch の行の key(getKey)", () => {
  const USER_PATH = "/api/users/by-ids";

  it("getKey で行を照らし合わせる(ユーザーは従業員番号で読み、内部の id では照らし合わせない)", async () => {
    const spy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () =>
      jsonResponse([
        { id: "U-1", employeeNumber: "E001", name: "在庫太郎" },
        { id: "U-9", employeeNumber: "E999", name: "別の人" },
      ]),
    );
    vi.stubGlobal("fetch", spy);
    const rows = await requestMasterRowsByIds<{ id: string; employeeNumber: string; name: string }>(
      USER_PATH,
      ["E001", "E002"],
      (row) => row.employeeNumber,
    );

    expect(rows.map((r) => r.name)).toEqual(["在庫太郎"]);
    expect(String(spy.mock.calls[0][0])).toBe("/api/users/by-ids?ids=E001,E002");
  });

  it("requestMasterRowById も getKey で照らし合わせ、見つからない従業員番号は null", async () => {
    vi.stubGlobal("fetch", vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => jsonResponse([{ id: "U-1", employeeNumber: "E001" }])));
    const key = (row: { employeeNumber: string }) => row.employeeNumber;

    expect(await requestMasterRowById<{ id: string; employeeNumber: string }>(USER_PATH, "E001", key)).toMatchObject({ id: "U-1" });
    expect(await requestMasterRowById<{ id: string; employeeNumber: string }>(USER_PATH, "U-1", key)).toBeNull();
  });

  it("キャッシュは読み込み先と id で持つ(別の key の読み込みで同じ id を取り違えない)", async () => {
    const spy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => jsonResponse([{ id: "X", employeeNumber: "E001", name: "従業員" }]));
    vi.stubGlobal("fetch", spy);
    const byNumber = await requestMasterRowById<{ id: string; employeeNumber: string; name: string }>(USER_PATH, "E001", (r) => r.employeeNumber);
    expect(byNumber?.name).toBe("従業員");
    // 同じ読み込み先・同じ id は、キャッシュから返り、by-ids を増やさない
    const again = await requestMasterRowById<{ id: string; employeeNumber: string; name: string }>(USER_PATH, "E001", (r) => r.employeeNumber);
    expect(again?.name).toBe("従業員");
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
