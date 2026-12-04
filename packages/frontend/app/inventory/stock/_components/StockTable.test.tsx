import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { StockTable } from "./StockTable";
import type { StockRecord } from "../_types";

// TSK-019: StockTable のテスト(空表示・名称の併記と代替表示・品質区分ラベル・操作ボタンの出し分け・ソートの通知)
const stocks: StockRecord[] = [
  {
    id: "S1",
    itemId: "ITEM-1",
    itemName: "ボルトA",
    warehouseId: "WH-1",
    warehouseName: "本社倉庫",
    locationId: "LOC-1",
    locationName: "A-01",
    lotNumber: "NONE",
    accountCode: "ACC-1",
    qualityStatus: "DAMAGED",
    quantity: 7,
    updatedAt: "2026-11-01T00:00:00.000Z",
  },
  {
    id: "S2",
    itemId: "ITEM-2",
    itemName: null,
    warehouseId: "WH-2",
    warehouseName: null,
    locationId: "LOC-2",
    locationName: null,
    lotNumber: "LOT-1",
    accountCode: "ACC-1",
    qualityStatus: "UNKNOWN_STATUS",
    quantity: 3,
    updatedAt: "2026-11-02T00:00:00.000Z",
  },
];

describe("StockTable", () => {
  it("在庫が無いときは空メッセージを出す", () => {
    render(<StockTable stocks={[]} />);
    expect(screen.getByText("該当するデータはありません")).toBeTruthy();
  });

  it("倉庫名・ロケーション名・品目名がある時は併記し、無い時はIDを表示する", () => {
    render(<StockTable stocks={stocks} />);
    expect(screen.getByText("本社倉庫")).toBeTruthy();
    expect(screen.getByText("(A-01)")).toBeTruthy();
    expect(screen.getByText("(ボルトA)")).toBeTruthy();
    expect(screen.getByText("WH-2")).toBeTruthy();
    expect(screen.getByText("LOC-2")).toBeTruthy();
    expect(screen.getByText("ITEM-2")).toBeTruthy();
  });

  it("品質区分はラベルに変換し、未知の値はそのまま表示する", () => {
    render(<StockTable stocks={stocks} />);
    expect(screen.getByText("🔴 破損品")).toBeTruthy();
    expect(screen.getByText("UNKNOWN_STATUS")).toBeTruthy();
  });

  it("操作用のコールバックが無ければ操作列もボタンも出さない", () => {
    render(<StockTable stocks={stocks} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("操作コールバックを渡した時だけ対応するボタンを出し、押すと対象の在庫を渡す", () => {
    const onReclassify = vi.fn();
    const onReturn = vi.fn();
    render(<StockTable stocks={stocks} onReclassify={onReclassify} onReturn={onReturn} />);
    expect(screen.queryByRole("button", { name: "🗑️ 廃棄" })).toBeNull();
    expect(screen.queryByRole("button", { name: "🔒 引当確認" })).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: "🔴 品質区分変更" })[1]);
    expect(onReclassify).toHaveBeenCalledWith(stocks[1]);
    fireEvent.click(screen.getAllByRole("button", { name: "↩️ 返品" })[0]);
    expect(onReturn).toHaveBeenCalledWith(stocks[0]);
  });

  it("引当確認のボタンは onViewReservations を渡したときだけ出る", () => {
    const onViewReservations = vi.fn();
    render(<StockTable stocks={stocks} onViewReservations={onViewReservations} />);
    fireEvent.click(screen.getAllByRole("button", { name: "🔒 引当確認" })[0]);
    expect(onViewReservations).toHaveBeenCalledWith(stocks[0]);
  });

  it("列見出しをクリックすると onSortChange に列のキーを渡す(Shift なしなので additive は false)", () => {
    const onSortChange = vi.fn();
    render(<StockTable stocks={stocks} onSortChange={onSortChange} />);
    fireEvent.click(screen.getByText("数量"));
    expect(onSortChange).toHaveBeenCalledWith("quantity", false);
  });
});
