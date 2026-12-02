import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SalesInvoiceSearchForm } from "./SalesInvoiceSearchForm";
import type { SalesInvoiceSearchFilters } from "../_types";

const emptyFilters: SalesInvoiceSearchFilters = {
  id: "",
  title: "",
  partnerId: "",
  itemName: "",
  documentType: "",
  startDate: "",
  endDate: "",
  salesPerson: "",
};

// TSK-019: SalesInvoiceSearchForm のテスト(種別の絞り込み・入力の反映・自社担当者の選択・条件のクリア)

function renderForm(filters: Partial<SalesInvoiceSearchFilters> = {}) {
  const setFilters = vi.fn();
  const onClear = vi.fn();
  render(
    <SalesInvoiceSearchForm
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

describe("SalesInvoiceSearchForm: 絞り込みの入力", () => {
  it("売上管理コードを入力すると、絞り込みへ反映する", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByPlaceholderText("UR-から始まる番号"), { target: { value: "UR-1" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", id: "UR-1" });
  });

  it("種別を選ぶと、その種別で絞り込む(赤伝の種別も選べる)", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByRole("option", { name: "赤伝(訂正)" }).closest("select")!, {
      target: { value: "CORRECTION" },
    });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", documentType: "CORRECTION" });
  });

  it("自社担当者は社員番号で絞り込む", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByRole("option", { name: "営業太郎 (E-1)" }).closest("select")!, {
      target: { value: "E-1" },
    });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", salesPerson: "E-1" });
  });
});

describe("SalesInvoiceSearchForm: 条件のクリア", () => {
  it("条件をクリアを押すと、クリアを呼ぶ", () => {
    const { onClear } = renderForm({ id: "UR-1" });
    expect(screen.getByPlaceholderText("UR-から始まる番号")).toHaveValue("UR-1");
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
