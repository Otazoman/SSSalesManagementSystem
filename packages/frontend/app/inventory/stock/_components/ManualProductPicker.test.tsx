import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { ManualProductPicker } from "./ManualProductPicker";
import type { ProductListRow } from "../../../_shared/types/master-rows";

// PERF-13: 品目は全件を読まず、入力した文字で候補を検索して選ぶ(候補は一覧 API の keyword 検索)
function product(id: string, name: string): ProductListRow {
  return {
    id, name, isPurchased: true, isSales: true, isService: false, baseUnitCode: "pcs", taxCategoryCode: "T10",
    productBarcode: null, accountCode: null, supplierId: null, supplierPartNumber: null, memo: null,
    status: "active", standardSalesPrice: 100, standardPurchasePrice: 50, attachments: [],
  } as ProductListRow;
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

describe("ManualProductPicker(品目の検索で選ぶ欄)", () => {
  it("初期表示では品目の一覧を読まない(全件の取得をしない)", () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }));
    vi.stubGlobal("fetch", fetchSpy);
    render(<ManualProductPicker onSelect={() => {}} />, { wrapper: SwrTestWrapper });
    expect(screen.getByLabelText("品目をPC検索で選択")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("文字を入力すると keyword で候補を検索し、候補をクリックするとその品目を onSelect に渡す", async () => {
    const rows = [product("ITEM-001", "ボルトA"), product("ITEM-002", "ナットB")];
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      const keyword = url.searchParams.get("keyword");
      const matched = rows.filter((r) => r.name.includes(keyword ?? "") || r.id.includes(keyword ?? ""));
      return jsonResponse({ data: matched, pagination: { page: 1, limit: 20, total: matched.length, totalPages: 1 } });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const onSelect = vi.fn();
    render(<ManualProductPicker onSelect={onSelect} />, { wrapper: SwrTestWrapper });

    // 欄を開くと候補の listbox にも同じ aria-label が付くため、入力欄は combobox の役割で取る
    fireEvent.focus(screen.getByRole("combobox", { name: "品目をPC検索で選択" }));
    fireEvent.change(screen.getByRole("combobox", { name: "品目をPC検索で選択" }), { target: { value: "ナット" } });
    const option = await screen.findByRole("option", { name: /ナットB/ }, { timeout: 2000 });
    expect(screen.queryByRole("option", { name: /ボルトA/ })).toBeNull();
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("keyword=%E3%83%8A%E3%83%83%E3%83%88") || String(u).includes("keyword=ナット"))).toBe(true);

    fireEvent.click(option);
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(rows[1]));
  });
});
