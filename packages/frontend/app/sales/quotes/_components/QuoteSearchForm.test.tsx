import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QuoteSearchForm } from "./QuoteSearchForm";
import type { QuoteSearchFilters } from "../_types";

const emptyFilters = {
  id: "",
  title: "",
  partnerId: "",
  itemName: "",
  startDate: "",
  endDate: "",
  salesPerson: "",
} satisfies QuoteSearchFilters;

// TSK-019: QuoteSearchForm のテスト(入力が絞り込みへ反映される・担当者の選択肢・条件のクリア)

function renderForm(filters: Partial<QuoteSearchFilters> = {}) {
  const setFilters = vi.fn();
  const onClear = vi.fn();
  render(
    <QuoteSearchForm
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

describe("QuoteSearchForm: 絞り込みの入力", () => {
  it("見積管理コードと件名の入力を、絞り込みへ反映する", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByPlaceholderText("QT-から始まる番号"), { target: { value: "QT-1" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", id: "QT-1" });
  });

  it("含まれる品目は、入力した品目名で絞り込む", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByPlaceholderText("品目名を入力または選択"), { target: { value: "品目A" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", itemName: "品目A" });
  });

  it("自社担当者は社員番号で絞り込む", () => {
    const { setFilters } = renderForm();
    const select = screen.getByRole("option", { name: "営業太郎 (E-1)" }).closest("select")!;
    fireEvent.change(select, { target: { value: "E-1" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", salesPerson: "E-1" });
  });

  it("自社担当者の選択肢は、名前と社員番号を出す", () => {
    renderForm();
    expect(screen.getByRole("option", { name: "営業太郎 (E-1)" })).toBeInTheDocument();
  });
});

describe("QuoteSearchForm: 条件のクリア", () => {
  it("条件をクリアを押すと、クリアを呼ぶ", () => {
    const { onClear } = renderForm({ id: "QT-1" });
    expect(screen.getByPlaceholderText("QT-から始まる番号")).toHaveValue("QT-1");
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
