import { describe, it, expect, vi, afterEach } from "vitest";
import type { ComponentProps } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { OrderItemsTable } from "./OrderItemsTable";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

afterEach(() => resetMasterByIdsForTests());

// TSK-019: OrderItemsTable のテスト(明細の小計・値引きの表示・税の内訳の出し分け・行の操作と入力の通知・既定の行の制限)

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
    deliveryDate: null,
    ...overrides,
  };
}

// 品目は全件を読まず、候補検索と by-ids で読む(PERF-13)
const PRODUCTS = [{ id: "PRD-1", name: "品目A", standardSalesPrice: 800, baseUnitCode: "PCS", taxCategoryCode: "TX10" }];

function renderTable(overrides: Partial<ComponentProps<typeof OrderItemsTable>> = {}) {
  const handlers = {
    onItemTypeChange: vi.fn(),
    onItemChange: vi.fn(),
    onAddItemRow: vi.fn(),
    onRemoveItemRow: vi.fn(),
    onMoveItemUp: vi.fn(),
    onMoveItemDown: vi.fn(),
  };
  const totals = {
    calcSubTotal: () => 2000,
    calcGrossSubTotal: () => 2000,
    calcDiscountTotal: () => 0,
    calcTax: () => 200,
    calcTotal: () => 2200,
  };
  stubMasterByIds({ products: PRODUCTS });
  render(
    <OrderItemsTable
      items={[item()] as never}
      {...handlers}
      {...totals}
      {...overrides}
    />,
    { wrapper: SwrTestWrapper },
  );
  return handlers;
}

describe("OrderItemsTable: 小計と合計", () => {
  it("各行の小計は、数量×単価で出す", () => {
    renderTable();
    expect(screen.getByText("¥2,000", { selector: "td" })).toBeInTheDocument();
  });

  it("数量か単価がマイナスの行は「値引き」と付けて赤で出す", () => {
    renderTable({ items: [item({ quantity: 1, unitPrice: -300, inputType: "DIRECT", itemId: "X", itemName: "値引" })] as never });
    expect(screen.getByText("値引き")).toBeInTheDocument();
    expect(screen.getByText("¥-300", { selector: "td" })).toHaveClass("text-rose-600");
  });

  it("値引きの合計があれば、その行を出す(符号は付けて表示する)", () => {
    renderTable({ calcDiscountTotal: () => -500 });
    expect(screen.getByText("値引き合計:")).toBeInTheDocument();
    expect(screen.getByText("-¥500")).toBeInTheDocument();
  });

  it("値引きが無ければ、値引きの合計の行は出さない", () => {
    renderTable();
    expect(screen.queryByText("値引き合計:")).not.toBeInTheDocument();
  });

  it("税の内訳が無い時は、消費税(10%)を一つの行で出す", () => {
    renderTable();
    expect(screen.getByText("消費税 (10%):")).toBeInTheDocument();
    expect(screen.getByText("¥200")).toBeInTheDocument();
    expect(screen.getByText("¥2,200")).toBeInTheDocument();
  });

  it("税の内訳があれば、税率ごとの行を、対象の金額がある率だけ出す", () => {
    renderTable({
      calcTaxBreakdown: () => ({
        rate10: { excl: 1000, tax: 100 },
        rate8: { excl: 0, tax: 0 },
        rate0: { excl: 500, tax: 0 },
      }),
    });
    expect(screen.getByText("消費税 (10%対象):")).toBeInTheDocument();
    expect(screen.queryByText("消費税 (8%対象):")).not.toBeInTheDocument();
    expect(screen.getByText("非課税分:")).toBeInTheDocument();
    expect(screen.getByText("¥500")).toBeInTheDocument();
    expect(screen.queryByText("消費税 (10%):")).not.toBeInTheDocument();
  });
});

describe("OrderItemsTable: 行の操作", () => {
  it("数量を変えると、数値として通知する", () => {
    const { onItemChange } = renderTable();
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "5" } });
    expect(onItemChange).toHaveBeenCalledWith(0, "quantity", 5);
  });

  it("単価を変えると、数値として通知する", () => {
    const { onItemChange } = renderTable();
    fireEvent.change(screen.getAllByRole("spinbutton")[1], { target: { value: "750" } });
    expect(onItemChange).toHaveBeenCalledWith(0, "unitPrice", 750);
  });

  it("選ばれている品目の名前は by-ids で読んで出す", async () => {
    renderTable();
    expect(await screen.findByDisplayValue("PRD-1 品目A")).toBeInTheDocument();
  });

  it("候補から品目を選ぶと、品目のIDと、その品目の行を通知する", async () => {
    const { onItemChange } = renderTable({ items: [item({ itemId: "" })] as never });
    fireEvent.change(screen.getByLabelText("明細1の品目"), { target: { value: "品" } });
    fireEvent.click(await screen.findByRole("option", { name: "PRD-1 品目A" }));
    expect(onItemChange).toHaveBeenCalledWith(
      0,
      "itemId",
      "PRD-1",
      expect.objectContaining({ id: "PRD-1", name: "品目A", standardSalesPrice: 800, baseUnitCode: "PCS" }),
    );
  });

  it("形式を手入力に変えると、形式の変更を通知する", () => {
    const { onItemTypeChange } = renderTable();
    fireEvent.change(screen.getByRole("option", { name: "マスタ選択" }).closest("select")!, {
      target: { value: "DIRECT" },
    });
    expect(onItemTypeChange).toHaveBeenCalledWith(0, "DIRECT");
  });

  it("納期を空にすると、納期を空(null)で通知する", () => {
    const { onItemChange } = renderTable({ items: [item({ deliveryDate: "2026-10-01" })] as never });
    fireEvent.change(screen.getByLabelText("1行目の納期"), { target: { value: "" } });
    expect(onItemChange).toHaveBeenCalledWith(0, "deliveryDate", null);
  });

  it("上へ・下への移動と削除は、通知する", () => {
    const handlers = renderTable({ items: [item({ itemId: "PRD-1" }), item({ itemId: "PRD-1" })] as never });
    const upButtons = screen.getAllByTitle("上へ移動");
    const downButtons = screen.getAllByTitle("下へ移動");
    expect(upButtons[0]).toBeDisabled();
    expect(downButtons[1]).toBeDisabled();
    fireEvent.click(downButtons[0]);
    expect(handlers.onMoveItemDown).toHaveBeenCalledWith(0);
    fireEvent.click(upButtons[1]);
    expect(handlers.onMoveItemUp).toHaveBeenCalledWith(1);
  });

  it("明細が1行だけの時は、削除を押せない", () => {
    renderTable();
    expect(screen.getByRole("button", { name: "🗑️" })).toBeDisabled();
  });

  it("行を追加を押すと、行の追加を通知する", () => {
    const handlers = renderTable();
    fireEvent.click(screen.getByRole("button", { name: "＋ 行を追加" }));
    expect(handlers.onAddItemRow).toHaveBeenCalledTimes(1);
  });
});

describe("OrderItemsTable: 手入力の明細", () => {
  it("手入力の明細は、品目のIDと品目名を入力でき、変更を通知する", () => {
    const { onItemChange } = renderTable({
      items: [item({ inputType: "DIRECT", itemId: "", itemName: "" })] as never,
    });
    fireEvent.change(screen.getByPlaceholderText("自由な品目名"), { target: { value: "雑費" } });
    expect(onItemChange).toHaveBeenCalledWith(0, "itemName", "雑費");
  });

  it("備考の入力を、明細の備考として通知する", () => {
    const { onItemChange } = renderTable();
    fireEvent.change(screen.getByPlaceholderText("明細備考(任意)"), { target: { value: "急ぎ" } });
    expect(onItemChange).toHaveBeenCalledWith(0, "memo", "急ぎ");
  });
});
