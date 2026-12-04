import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ManualProductPicker } from "./ManualProductPicker";
import type { ProductRecord } from "../_types";

// TSK-019: ManualProductPicker のテスト(品目名・品目コードでの絞り込み・50件までの表示・選択時の通知)
const products: ProductRecord[] = [
  { id: "ITEM-001", name: "ボルトA", productBarcode: null, accountCode: null, baseUnitCode: "PCS", status: "ACTIVE" },
  { id: "ITEM-002", name: "ナットB", productBarcode: null, accountCode: null, baseUnitCode: "PCS", status: "ACTIVE" },
];

describe("ManualProductPicker", () => {
  it("初期表示は全品目を品目コードと名称つきで表示する", () => {
    render(<ManualProductPicker products={products} onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: /ITEM-001/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /ナットB/ })).toBeTruthy();
  });

  it("品目名のキーワードで絞り込み、大文字小文字は区別しない", () => {
    render(<ManualProductPicker products={products} onSelect={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText("品目名・品目コードで検索"), { target: { value: "ナット" } });
    expect(screen.queryByRole("button", { name: /ボルトA/ })).toBeNull();
    expect(screen.getByRole("button", { name: /ナットB/ })).toBeTruthy();
  });

  it("品目コードでも絞り込める(英字は大文字小文字を区別しない)", () => {
    render(<ManualProductPicker products={products} onSelect={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText("品目名・品目コードで検索"), { target: { value: "item-002" } });
    expect(screen.queryByRole("button", { name: /ボルトA/ })).toBeNull();
    expect(screen.getByRole("button", { name: /ナットB/ })).toBeTruthy();
  });

  it("該当が無いときは案内を出す", () => {
    render(<ManualProductPicker products={products} onSelect={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText("品目名・品目コードで検索"), { target: { value: "存在しない" } });
    expect(screen.getByText("該当する品目がありません")).toBeTruthy();
  });

  it("候補をクリックするとその品目をonSelectに渡す", () => {
    const onSelect = vi.fn();
    render(<ManualProductPicker products={products} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: /ボルトA/ }));
    expect(onSelect).toHaveBeenCalledWith(products[0]);
  });

  it("表示は先頭50件までに制限される", () => {
    const many: ProductRecord[] = Array.from({ length: 60 }, (_, i) => ({
      id: `M-${String(i).padStart(3, "0")}`,
      name: `品目${i}`,
      productBarcode: null,
      accountCode: null,
      baseUnitCode: "PCS",
      status: "ACTIVE",
    }));
    render(<ManualProductPicker products={many} onSelect={() => {}} />);
    expect(screen.getAllByRole("button")).toHaveLength(50);
  });
});
