// TSK-019: ItemReorderSettingTable のテスト(権限による編集・削除の活性と行クリック編集を確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ItemReorderSettingTable } from "./ItemReorderSettingTable";
import { ItemReorderSettingRecord } from "../_types";

const settings: ItemReorderSettingRecord[] = [
  {
    id: "rs-1",
    itemId: "ITM-001",
    itemName: "ネジA",
    warehouseId: "WH-01",
    warehouseName: "第一倉庫",
    reorderPoint: 10,
    safetyStock: 3,
    memo: "メモ",
    status: "active",
  },
  {
    id: "rs-2",
    itemId: "ITM-002",
    itemName: "ボルトB",
    warehouseId: "WH-02",
    warehouseName: "第二倉庫",
    reorderPoint: 5,
    safetyStock: 1,
    memo: null,
    status: "temporary",
  },
];

function setup(overrides: Partial<Parameters<typeof ItemReorderSettingTable>[0]> = {}) {
  const onStartEdit = vi.fn();
  const onDelete = vi.fn();
  render(
    <ItemReorderSettingTable
      settings={settings}
      editingData={null}
      canUpdate
      canDelete
      onStartEdit={onStartEdit}
      onDelete={onDelete}
      {...overrides}
    />,
  );
  return { onStartEdit, onDelete };
}

describe("ItemReorderSettingTable", () => {
  it("品目・倉庫・発注点・安全在庫を表示する", () => {
    setup();
    expect(screen.getByText("[ITM-001] ネジA")).toBeInTheDocument();
    expect(screen.getByText("[WH-01] 第一倉庫")).toBeInTheDocument();
    expect(screen.getByText("10")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("statusに応じて有効/仮登録のバッジを表示する", () => {
    setup();
    expect(screen.getByText("有効")).toBeInTheDocument();
    expect(screen.getByText("仮登録/申請中")).toBeInTheDocument();
  });

  it("行クリックでonStartEditを呼ぶ", async () => {
    const { onStartEdit } = setup();
    await userEvent.click(screen.getByText("[ITM-002] ボルトB"));
    expect(onStartEdit).toHaveBeenCalledWith(settings[1]);
  });

  it("canUpdate:falseの場合は行クリックでも編集を開始しない", async () => {
    const { onStartEdit } = setup({ canUpdate: false });
    await userEvent.click(screen.getByText("[ITM-002] ボルトB"));
    expect(onStartEdit).not.toHaveBeenCalled();
  });

  it("編集ボタンはonStartEditを呼び、削除ボタンはonDeleteを呼ぶ", async () => {
    const { onStartEdit, onDelete } = setup();
    const editButtons = screen.getAllByRole("button", { name: "編集" });
    await userEvent.click(editButtons[0]);
    expect(onStartEdit).toHaveBeenCalledWith(settings[0]);
    await userEvent.click(screen.getAllByRole("button", { name: "削除" })[1]);
    expect(onDelete).toHaveBeenCalledWith(settings[1]);
  });

  it("canUpdate:false・canDelete:falseの場合は編集・削除ボタンが無効になる", () => {
    setup({ canUpdate: false, canDelete: false });
    screen.getAllByRole("button", { name: "編集" }).forEach((btn) => expect(btn).toBeDisabled());
    screen.getAllByRole("button", { name: "削除" }).forEach((btn) => expect(btn).toBeDisabled());
  });
});
