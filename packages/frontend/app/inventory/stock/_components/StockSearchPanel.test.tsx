import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { StockSearchPanel } from "./StockSearchPanel";

// TSK-019: StockSearchPanel のテスト(選択肢の表示形式・各選択の変更通知・条件クリアの呼び出し)
const warehouses = [
  { id: "WH-1", name: "本社倉庫", warehouseType: "NORMAL", status: "active" },
  { id: "WH-2", name: "第2倉庫", warehouseType: "NORMAL", status: "active" },
];
const locations = [{ id: "LOC-1", warehouseId: "WH-1", name: "A-01", status: "active" }];
const products = [
  { id: "ITEM-1", name: "ボルトA", productBarcode: null, accountCode: null, baseUnitCode: "PCS", status: "active" },
];

function renderPanel(overrides: Partial<Parameters<typeof StockSearchPanel>[0]> = {}) {
  const props = {
    warehouses,
    locations,
    products,
    warehouseId: "",
    setWarehouseId: vi.fn(),
    locationId: "",
    setLocationId: vi.fn(),
    itemId: "",
    setItemId: vi.fn(),
    onClear: vi.fn(),
    ...overrides,
  };
  render(<StockSearchPanel {...props} />);
  return props;
}

describe("StockSearchPanel", () => {
  it("各選択肢は「ID (名称)」の形で表示し、先頭に「すべて」を置く", () => {
    renderPanel();
    expect(screen.getByRole("option", { name: "WH-1 (本社倉庫)" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "LOC-1 (A-01)" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "ITEM-1 (ボルトA)" })).toBeTruthy();
    expect(screen.getAllByRole("option", { name: "すべて" })).toHaveLength(3);
  });

  it("倉庫・ロケーション・品目の変更をそれぞれのセッターへ渡す", () => {
    const props = renderPanel();
    const [warehouseSelect, locationSelect, itemSelect] = screen.getAllByRole("combobox") as HTMLSelectElement[];

    fireEvent.change(warehouseSelect, { target: { value: "WH-2" } });
    expect(props.setWarehouseId).toHaveBeenCalledWith("WH-2");

    fireEvent.change(locationSelect, { target: { value: "LOC-1" } });
    expect(props.setLocationId).toHaveBeenCalledWith("LOC-1");

    fireEvent.change(itemSelect, { target: { value: "ITEM-1" } });
    expect(props.setItemId).toHaveBeenCalledWith("ITEM-1");
  });

  it("渡された値を選択状態として表示する", () => {
    renderPanel({ warehouseId: "WH-1", locationId: "LOC-1", itemId: "ITEM-1" });
    expect((screen.getAllByRole("combobox")[0] as HTMLSelectElement).value).toBe("WH-1");
    expect((screen.getAllByRole("combobox")[1] as HTMLSelectElement).value).toBe("LOC-1");
    expect((screen.getAllByRole("combobox")[2] as HTMLSelectElement).value).toBe("ITEM-1");
  });

  it("条件をクリアを押すと onClear を呼ぶ", () => {
    const props = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect(props.onClear).toHaveBeenCalledTimes(1);
  });
});
