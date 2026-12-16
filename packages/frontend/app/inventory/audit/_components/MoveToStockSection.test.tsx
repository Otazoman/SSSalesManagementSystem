import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MoveToStockSection } from "./MoveToStockSection";
import { TemporaryHolding } from "../_types/temporary-holdings";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { byIdsBody } from "../../_test-support/master-lookup-fixtures";

// PERF-15: ロケーションは全件を読まず、一時保管の倉庫の中から候補検索で選ぶ
const LOCATIONS = [
  { id: "LOC1", name: "A-1", warehouseId: "WH1", status: "active" },
  { id: "LOC9", name: "別倉庫の棚", warehouseId: "WH2", status: "active" },
];

// REQ-011(3): 自社品を品目マスタの品目として在庫へ移す
function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

const HOLDING: TemporaryHolding = { createdBy: "EMP001", createdAt: "2026-11-15T00:00:00.000Z", updatedBy: "EMP001", updatedAt: "2026-11-15T00:00:00.000Z",
  id: "TH-1", category: "OWN", itemName: "仮置きの部材", spec: null, quantity: 4, unitName: "個", warehouseId: "WH1", locationId: null,
  sourceType: null, sourceId: null, sourceItemId: null, partnerId: null, receivedDate: "2026-11-15", plannedReleaseDate: null, status: "HOLDING",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetMasterRowBatchForTests();
});

describe("MoveToStockSection(REQ-011(3))", () => {
  it("同じ倉庫のロケーションだけを候補検索で選べ、品目とロケーションを選んで在庫へ移す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const posted: unknown[] = [];
    const searched: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        // 品目は全件を読まず、入力した文字で候補を検索して選ぶ(PERF-13)
        if (url.startsWith("/api/products?")) {
          const rows = [{ id: "ITEM1", name: "登録した品目" }];
          return json({ data: rows, pagination: { page: 1, limit: 20, total: rows.length, totalPages: 1 } });
        }
        if (url.startsWith("/api/locations/by-ids")) return json(byIdsBody(LOCATIONS, url));
        if (url.startsWith("/api/locations?")) {
          const params = new URL(url, "http://localhost").searchParams;
          searched.push(new URL(url, "http://localhost"));
          const rows = LOCATIONS.filter((l) => l.warehouseId === params.get("warehouseId") && l.name.includes(params.get("keyword") ?? ""));
          return json({ data: rows, pagination: { page: 1, limit: 20, total: rows.length, totalPages: 1 } });
        }
        if (url.includes("/move-to-stock")) {
          posted.push(JSON.parse(String(init?.body)));
          return json({ message: "在庫へ移しました" });
        }
        return json([]);
      }),
    );
    const onMoved = vi.fn();
    const user = userEvent.setup();
    render(<MoveToStockSection holding={HOLDING} onMoved={onMoved} />, { wrapper: SwrTestWrapper });

    // 一時保管の倉庫(WH1)の中だけを候補にする
    await user.type(screen.getByLabelText("ロケーション"), "A");
    await user.click(await screen.findByRole("option", { name: "A-1(LOC1)" }));
    expect(searched.length).toBeGreaterThan(0);
    expect(searched.every((u) => u.searchParams.get("warehouseId") === "WH1")).toBe(true);
    expect(screen.queryByRole("option", { name: /別倉庫の棚/ })).not.toBeInTheDocument();

    const itemInput = screen.getByLabelText("品目");
    fireEvent.focus(itemInput);
    fireEvent.change(itemInput, { target: { value: "ITEM1" } });
    fireEvent.click(await screen.findByRole("option", { name: /登録した品目/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "在庫へ移す" }));
    });
    await waitFor(() => expect(onMoved).toHaveBeenCalledWith("在庫へ移しました"));
    expect(posted[0]).toMatchObject({ itemId: "ITEM1", locationId: "LOC1" });
  });
});
