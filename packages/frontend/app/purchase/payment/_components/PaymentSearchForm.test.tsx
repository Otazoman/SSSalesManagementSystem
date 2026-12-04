import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PaymentSearchForm } from "./PaymentSearchForm";
import type { PaymentSearchFilters } from "../_types";

const emptyFilters: PaymentSearchFilters = { id: "", title: "", partnerId: "", startDate: "", endDate: "" };

// TSK-019: PaymentSearchForm のテスト(支払の絞り込み検索。入力は条件の更新へ、クリアは onClear へ渡す)

function lastUpdate(setFilters: ReturnType<typeof vi.fn>) {
  const updater = setFilters.mock.calls.at(-1)?.[0] as (p: Record<string, string>) => Record<string, string>;
  return updater({});
}

describe("PaymentSearchForm", () => {
  it("支払管理コード・支払件名の入力を、それぞれの条件として更新する", () => {
    const setFilters = vi.fn();
    render(<PaymentSearchForm partners={[]} filters={emptyFilters} setFilters={setFilters} onClear={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText("PM-から始まる番号"), { target: { value: "PM-3" } });
    expect(lastUpdate(setFilters)).toEqual({ id: "PM-3" });

    fireEvent.change(screen.getByPlaceholderText("件名キーワード"), { target: { value: "月次" } });
    expect(lastUpdate(setFilters)).toEqual({ title: "月次" });
  });

  it("支払先の選択と支払日の期間(FROM・TO)を、それぞれの条件として更新する", () => {
    const setFilters = vi.fn();
    const { container } = render(
      <PaymentSearchForm partners={[{ id: "P-1", name: "仕入先A" }] as never} filters={emptyFilters} setFilters={setFilters} onClear={vi.fn()} />,
    );
    fireEvent.change(screen.getByDisplayValue("全取引先(すべて)"), { target: { value: "P-1" } });
    expect(lastUpdate(setFilters)).toEqual({ partnerId: "P-1" });

    const dates = container.querySelectorAll('input[type="date"]');
    fireEvent.change(dates[0], { target: { value: "2026-11-01" } });
    expect(lastUpdate(setFilters)).toEqual({ startDate: "2026-11-01" });
    fireEvent.change(dates[1], { target: { value: "2026-11-30" } });
    expect(lastUpdate(setFilters)).toEqual({ endDate: "2026-11-30" });
  });

  it("条件をクリアを押すと onClear を呼ぶ", () => {
    const onClear = vi.fn();
    render(<PaymentSearchForm partners={[]} filters={emptyFilters} setFilters={vi.fn()} onClear={onClear} />);
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
