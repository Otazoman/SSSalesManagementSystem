import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BillingSearchForm } from "./BillingSearchForm";
import type { BillingSearchFilters } from "../_types";

const emptyFilters: BillingSearchFilters = { id: "", title: "", partnerId: "", startDate: "", endDate: "" };

// TSK-019: BillingSearchForm のテスト(入力内容が絞り込みへ反映される・取引先の選択肢・条件のクリア)

function renderForm(filters: Partial<BillingSearchFilters> = {}) {
  const setFilters = vi.fn();
  const onClear = vi.fn();
  render(
    <BillingSearchForm
      partners={[{ id: "P-1", name: "取引先1" }] as never}
      filters={{ ...emptyFilters, ...filters }}
      setFilters={setFilters}
      onClear={onClear}
    />,
  );
  return { setFilters, onClear };
}

// setFilters へ渡された更新関数を、前の条件に対して適用した結果を返す
function appliedFilters(setFilters: ReturnType<typeof vi.fn>) {
  const updater = setFilters.mock.calls[0][0] as (prev: Record<string, string>) => Record<string, string>;
  return updater({ keep: "x" });
}

describe("BillingSearchForm: 絞り込みの入力", () => {
  it("請求管理コードを入力すると、その値を絞り込みへ反映する(他の条件は残す)", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByPlaceholderText("BL-から始まる番号"), { target: { value: "BL-2026" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", id: "BL-2026" });
  });

  it("請求先を選ぶと、その取引先で絞り込む", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "P-1" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", partnerId: "P-1" });
  });

  it("請求日の期間を入力すると、開始日・終了日を反映する", () => {
    const { setFilters } = renderForm();
    const dates = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dates[0], { target: { value: "2026-09-01" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", startDate: "2026-09-01" });
  });

  it("取引先の選択肢に、全取引先と取引先一覧が並ぶ", () => {
    renderForm();
    expect(screen.getByRole("option", { name: "全取引先(すべて)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "[P-1] 取引先1" })).toBeInTheDocument();
  });
});

describe("BillingSearchForm: 条件のクリア", () => {
  it("条件をクリアを押すと、クリアを呼ぶ", () => {
    const { onClear } = renderForm({ id: "BL-1" });
    expect(screen.getByPlaceholderText("BL-から始まる番号")).toHaveValue("BL-1");
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
