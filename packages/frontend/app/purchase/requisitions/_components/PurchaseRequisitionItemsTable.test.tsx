import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PurchaseRequisitionItemsTable } from "./PurchaseRequisitionItemsTable";
import { PurchaseRequisitionItemRecord, ItemMaster } from "../_types";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";

// PERF-13: 品目は候補検索(/api/products?keyword=)で選ぶ。候補の行は選んだ行としてそのまま渡る
const candidate: ItemMaster = { id: "ITEM-1", name: "品目A", baseUnitCode: "PCS", taxCategoryCode: "TAX_10" };

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function stubProductSearch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/products") {
        return jsonResponse({ data: [candidate], pagination: { total: 1 } });
      }
      return jsonResponse([]);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

function baseItem(overrides: Partial<PurchaseRequisitionItemRecord> = {}): PurchaseRequisitionItemRecord {
  return {
    itemId: "",
    itemName: "",
    inputType: "MASTER",
    quantity: 1,
    estimatedUnitPrice: 0,
    ...overrides,
  };
}

function baseProps(overrides: Partial<Parameters<typeof PurchaseRequisitionItemsTable>[0]> = {}) {
  return {
    items: [baseItem()],
    units: [],
    taxCategories: [],
    isLocked: false,
    onItemTypeChange: vi.fn(),
    onItemChange: vi.fn(),
    onItemMasterSelect: vi.fn(),
    onItemQuantityChange: vi.fn(),
    onAddItemRow: vi.fn(),
    onRemoveItemRow: vi.fn(),
    onMoveItemUp: vi.fn(),
    onMoveItemDown: vi.fn(),
    calcSubTotal: () => 0,
    calcGrossSubTotal: () => 0,
    calcDiscountTotal: () => 0,
    calcTax: () => 0,
    calcTaxBreakdown: () => ({
      rate10: { excl: 0, tax: 0 },
      rate8: { excl: 0, tax: 0 },
      rate0: { excl: 0, tax: 0 },
    }),
    calcTotal: () => 0,
    ...overrides,
  };
}

describe("PurchaseRequisitionItemsTable", () => {
  it("品目をマスタ選択すると、選んだ行を渡す(単位/税区分/仕入単価の自動反映はフック側で行う)", async () => {
    stubProductSearch();
    const onItemMasterSelect = vi.fn();
    render(
      <SwrTestWrapper>
        <PurchaseRequisitionItemsTable {...baseProps({ onItemMasterSelect })} />
      </SwrTestWrapper>,
    );

    await userEvent.type(screen.getByRole("combobox", { name: "1行目の品目" }), "品目");
    await userEvent.click(await screen.findByRole("option", { name: "ITEM-1 品目A" }));

    expect(onItemMasterSelect).toHaveBeenCalledWith(0, expect.objectContaining({ id: "ITEM-1", baseUnitCode: "PCS", taxCategoryCode: "TAX_10" }));
  });

  it("数量を変更すると、onItemQuantityChangeを呼ぶ(仕入単価の再取得はフック側で行う)", async () => {
    const onItemQuantityChange = vi.fn();
    render(<PurchaseRequisitionItemsTable {...baseProps({ onItemQuantityChange })} />);

    const quantityInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(quantityInput, { target: { value: "5" } });

    expect(onItemQuantityChange).toHaveBeenCalledWith(0, 5);
  });

  it("合計金額を表示する", () => {
    render(<PurchaseRequisitionItemsTable {...baseProps({ calcTotal: () => 4950 })} />);
    expect(screen.getByText("¥4,950")).toBeInTheDocument();
  });

  it("「行を追加」クリックでonAddItemRowを呼ぶ", async () => {
    const onAddItemRow = vi.fn();
    render(<PurchaseRequisitionItemsTable {...baseProps({ onAddItemRow })} />);
    await userEvent.click(screen.getByRole("button", { name: "＋ 行を追加" }));
    expect(onAddItemRow).toHaveBeenCalledTimes(1);
  });
});
