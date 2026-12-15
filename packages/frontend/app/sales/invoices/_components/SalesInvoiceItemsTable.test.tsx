import { describe, it, expect, vi, afterEach } from "vitest";
import type { ComponentProps } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { SalesInvoiceItemsTable } from "./SalesInvoiceItemsTable";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

afterEach(() => resetMasterByIdsForTests());

// 品目は全件を読まず、候補検索と by-ids で読む(PERF-13)
const PRODUCTS = [{ id: "PRD-1", name: "品目A", standardSalesPrice: 800, baseUnitCode: "PCS", taxCategoryCode: "TX10" }];

// TSK-019: SalesInvoiceItemsTable のテスト(受注明細由来の印・小計と値引き・税の内訳・行の操作と入力の通知)

function item(overrides: Record<string, unknown> = {}) {
  return {
    itemId: "PRD-1",
    itemName: "",
    inputType: "MASTER",
    quantity: 2,
    unitPrice: 1000,
    unitCode: "",
    taxCategoryCode: "",
    accountCode: "",
    memo: "",
    sourceOrderItemId: null,
    ...overrides,
  };
}

function renderTable(overrides: Partial<ComponentProps<typeof SalesInvoiceItemsTable>> = {}) {
  const handlers = {
    onItemTypeChange: vi.fn(),
    onItemChange: vi.fn(),
    onAddItemRow: vi.fn(),
    onRemoveItemRow: vi.fn(),
    onMoveItemUp: vi.fn(),
    onMoveItemDown: vi.fn(),
  };
  stubMasterByIds({ products: PRODUCTS });
  render(
    <SalesInvoiceItemsTable
      items={[item()] as never}
      {...handlers}
      calcSubTotal={() => 2000}
      calcGrossSubTotal={() => 2000}
      calcDiscountTotal={() => 0}
      calcTax={() => 200}
      calcTotal={() => 2200}
      {...overrides}
    />,
    { wrapper: SwrTestWrapper },
  );
  return handlers;
}

describe("SalesInvoiceItemsTable: 表示", () => {
  it("受注の明細から作られた行には「受注明細由来」の印を付ける", () => {
    renderTable({ items: [item({ sourceOrderItemId: "SOI-1" })] as never });
    expect(screen.getByText("受注明細由来")).toBeInTheDocument();
  });

  it("受注の明細ではない行には、その印を出さない", () => {
    renderTable();
    expect(screen.queryByText("受注明細由来")).not.toBeInTheDocument();
  });

  it("行の小計は数量×単価で出し、マイナスの行は値引きとして赤で出す", () => {
    renderTable({ items: [item({ quantity: 1, unitPrice: -300, inputType: "DIRECT", itemId: "X", itemName: "値引" })] as never });
    expect(screen.getByText("値引き")).toBeInTheDocument();
    expect(screen.getByText("¥-300", { selector: "td" })).toHaveClass("text-rose-600");
  });

  it("値引きの合計と税の内訳を、合計の欄に出す", () => {
    renderTable({
      calcDiscountTotal: () => -500,
      calcTaxBreakdown: () => ({
        rate10: { excl: 1000, tax: 100 },
        rate8: { excl: 800, tax: 64 },
        rate0: { excl: 0, tax: 0 },
      }),
    });
    expect(screen.getByText("-¥500")).toBeInTheDocument();
    expect(screen.getByText("消費税 (10%対象):")).toBeInTheDocument();
    expect(screen.getByText("消費税 (8%対象):")).toBeInTheDocument();
    expect(screen.queryByText("非課税分:")).not.toBeInTheDocument();
    expect(screen.getByText("¥2,200")).toBeInTheDocument();
  });

  it("税の内訳が無い時は、消費税(10%)を一つの行で出す", () => {
    renderTable();
    expect(screen.getByText("消費税 (10%):")).toBeInTheDocument();
    expect(screen.getByText("¥200")).toBeInTheDocument();
  });
});

describe("SalesInvoiceItemsTable: 行の操作", () => {
  it("数量と単価の変更を、数値として通知する", () => {
    const { onItemChange } = renderTable();
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "4" } });
    expect(onItemChange).toHaveBeenCalledWith(0, "quantity", 4);
    fireEvent.change(screen.getAllByRole("spinbutton")[1], { target: { value: "900" } });
    expect(onItemChange).toHaveBeenCalledWith(0, "unitPrice", 900);
  });

  it("候補から品目を選ぶと、品目のIDと、その品目の行を通知する", async () => {
    const { onItemChange } = renderTable({ items: [item({ itemId: "" })] as never });
    fireEvent.change(screen.getByLabelText("明細1の品目"), { target: { value: "品" } });
    fireEvent.click(await screen.findByRole("option", { name: "PRD-1 品目A" }));
    expect(onItemChange).toHaveBeenCalledWith(
      0,
      "itemId",
      "PRD-1",
      expect.objectContaining({ id: "PRD-1", name: "品目A", standardSalesPrice: 800 }),
    );
  });

  it("形式を手入力に変えると、形式の変更を通知する", () => {
    const { onItemTypeChange } = renderTable();
    fireEvent.change(screen.getByRole("option", { name: "マスタ選択" }).closest("select")!, {
      target: { value: "DIRECT" },
    });
    expect(onItemTypeChange).toHaveBeenCalledWith(0, "DIRECT");
  });

  it("上へ・下への移動を通知し、先頭の上と末尾の下は押せない", () => {
    const handlers = renderTable({ items: [item(), item()] as never });
    expect(screen.getAllByTitle("上へ移動")[0]).toBeDisabled();
    expect(screen.getAllByTitle("下へ移動")[1]).toBeDisabled();
    fireEvent.click(screen.getAllByTitle("下へ移動")[0]);
    expect(handlers.onMoveItemDown).toHaveBeenCalledWith(0);
  });

  it("明細が1行だけの時は、削除を押せない。複数行なら削除を通知する", () => {
    const { unmount } = render(
      <SalesInvoiceItemsTable
        items={[item()] as never}
        onItemTypeChange={vi.fn()}
        onItemChange={vi.fn()}
        onAddItemRow={vi.fn()}
        onRemoveItemRow={vi.fn()}
        onMoveItemUp={vi.fn()}
        onMoveItemDown={vi.fn()}
        calcSubTotal={() => 0}
        calcGrossSubTotal={() => 0}
        calcDiscountTotal={() => 0}
        calcTax={() => 0}
        calcTotal={() => 0}
      />,
    );
    expect(screen.getByRole("button", { name: "🗑️" })).toBeDisabled();
    unmount();

    const handlers = renderTable({ items: [item(), item()] as never });
    fireEvent.click(screen.getAllByRole("button", { name: "🗑️" })[1]);
    expect(handlers.onRemoveItemRow).toHaveBeenCalledWith(1);
  });

  it("行を追加を押すと、行の追加を通知する", () => {
    const handlers = renderTable();
    fireEvent.click(screen.getByRole("button", { name: "＋ 行を追加" }));
    expect(handlers.onAddItemRow).toHaveBeenCalledTimes(1);
  });

  it("勘定科目と備考の変更を、明細の項目として通知する", () => {
    const { onItemChange } = renderTable();
    fireEvent.change(screen.getByPlaceholderText("明細備考(任意)"), { target: { value: "至急" } });
    expect(onItemChange).toHaveBeenCalledWith(0, "memo", "至急");
    fireEvent.change(screen.getByRole("option", { name: "勘定科目(品目マスタに従う)" }).closest("select")!, {
      target: { value: "" },
    });
    expect(onItemChange).toHaveBeenCalledWith(0, "accountCode", null);
  });
});
