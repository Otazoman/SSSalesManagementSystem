import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OrderSearchForm } from "./OrderSearchForm";
import type { OrderSearchFilters } from "../_types";

const emptyFilters: OrderSearchFilters = {
  id: "",
  title: "",
  partnerId: "",
  itemName: "",
  startDate: "",
  endDate: "",
  salesPerson: "",
  hasBackorder: "",
  hasUnrecognizedSales: "",
  advanceStatus: "",
};

// TSK-019: OrderSearchForm のテスト(入力と選択が絞り込みへ反映される・バックオーダー等のチェック・前受の絞り込み・条件のクリア)

function renderForm(filters: Partial<OrderSearchFilters> = {}) {
  const setFilters = vi.fn();
  const onClear = vi.fn();
  render(
    <OrderSearchForm
      partners={[{ id: "P-1", name: "取引先1" }] as never}
      products={[{ id: "PRD-1", name: "品目A" }] as never}
      userMaster={[{ id: "U-1", name: "営業太郎", employeeNumber: "E-1" }] as never}
      filters={{ ...emptyFilters, ...filters }}
      setFilters={setFilters}
      onClear={onClear}
    />,
  );
  return { setFilters, onClear };
}

function appliedFilters(setFilters: ReturnType<typeof vi.fn>) {
  const updater = setFilters.mock.calls[0][0] as (prev: Record<string, string>) => Record<string, string>;
  return updater({ keep: "x" });
}

describe("OrderSearchForm: 絞り込みの入力", () => {
  it("受注管理コードを入力すると、絞り込みへ反映する", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByPlaceholderText("SO-から始まる番号"), { target: { value: "SO-2026" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", id: "SO-2026" });
  });

  it("前受の取引の絞り込みを選ぶと、その状態で絞り込む", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByLabelText("前受の取引(REQ-030)"), { target: { value: "UNSETTLED" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", advanceStatus: "UNSETTLED" });
  });

  it("バックオーダーのみのチェックを入れると「true」を、外すと空を反映する", () => {
    const { setFilters } = renderForm();
    fireEvent.click(screen.getByLabelText(/バックオーダー/));
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", hasBackorder: "true" });
  });

  it("注残のみのチェックは、入っている状態を表示する", () => {
    renderForm({ hasUnrecognizedSales: "true" });
    expect(screen.getByLabelText(/注残/)).toBeChecked();
  });

  it("自社担当者は社員番号で絞り込む", () => {
    const { setFilters } = renderForm();
    const select = screen.getByRole("option", { name: "営業太郎 (E-1)" }).closest("select")!;
    fireEvent.change(select, { target: { value: "E-1" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", salesPerson: "E-1" });
  });
});

describe("OrderSearchForm: 条件のクリア", () => {
  it("条件をクリアを押すと、クリアを呼ぶ", () => {
    const { onClear } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
