// TSK-019: ColumnFormatTable のテスト(並び替え・出力の切替・見出し変更の受け渡しと、先頭/末尾の移動不可)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ColumnFormatTable } from "./ColumnFormatTable";

const COLUMNS = [
  { key: "entryDate", label: "計上日", enabled: true },
  { key: "amount", label: "金額", enabled: false },
  { key: "description", label: "摘要", enabled: true },
] as const;

function renderTable() {
  const props = {
    columns: COLUMNS.map((c) => ({ ...c })),
    onMove: vi.fn(),
    onToggle: vi.fn(),
    onRelabel: vi.fn(),
  };
  render(<ColumnFormatTable {...props} />);
  return props;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("ColumnFormatTable", () => {
  it("項目キーと説明、現在の見出し名を列ごとに表示する", () => {
    renderTable();

    expect(screen.getByText("entryDate")).toBeInTheDocument();
    expect(screen.getByText("計上日")).toBeInTheDocument();
    expect(screen.getByDisplayValue("金額")).toBeInTheDocument();
  });

  it("先頭行の上ボタンと末尾行の下ボタンは無効になる", () => {
    renderTable();

    const upButtons = screen.getAllByRole("button", { name: "上へ移動" });
    const downButtons = screen.getAllByRole("button", { name: "下へ移動" });
    expect(upButtons[0]).toBeDisabled();
    expect(upButtons[1]).toBeEnabled();
    expect(downButtons[2]).toBeDisabled();
    expect(downButtons[1]).toBeEnabled();
  });

  it("上下ボタンは対象行のindexと方向を onMove に渡す", () => {
    const props = renderTable();

    fireEvent.click(screen.getAllByRole("button", { name: "下へ移動" })[0]);
    expect(props.onMove).toHaveBeenLastCalledWith(0, 1);
    fireEvent.click(screen.getAllByRole("button", { name: "上へ移動" })[2]);
    expect(props.onMove).toHaveBeenLastCalledWith(2, -1);
  });

  it("出力チェックは現在値の反対を onToggle に渡す", () => {
    const props = renderTable();

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).not.toBeChecked();
    fireEvent.click(checkboxes[1]);
    expect(props.onToggle).toHaveBeenCalledWith("amount", true);
  });

  it("出力しない列は行を薄く表示する", () => {
    renderTable();

    const amountInput = screen.getByDisplayValue("金額");
    const row = amountInput.closest("tr");
    expect(row?.className).toContain("opacity-50");
  });

  it("見出し名の変更は onRelabel にキーと新しい名前を渡す", () => {
    const props = renderTable();

    fireEvent.change(screen.getByDisplayValue("摘要"), { target: { value: "摘要(明細)" } });
    expect(props.onRelabel).toHaveBeenCalledWith("description", "摘要(明細)");
  });
});
