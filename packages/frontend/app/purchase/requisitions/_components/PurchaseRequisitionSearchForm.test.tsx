import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRequisitionSearchForm } from "./PurchaseRequisitionSearchForm";

// TSK-019: PurchaseRequisitionSearchForm のテスト(購買申請の絞り込み検索。入力は条件の更新関数へ、クリアは onClear へ渡す)

function lastUpdate(setFilters: ReturnType<typeof vi.fn>) {
  const updater = setFilters.mock.calls.at(-1)?.[0] as (p: Record<string, string>) => Record<string, string>;
  return updater({});
}

describe("PurchaseRequisitionSearchForm", () => {
  it("申請番号・件名・品目の入力を、それぞれの条件として更新する", () => {
    const setFilters = vi.fn();
    render(
      <PurchaseRequisitionSearchForm suppliers={[]} userMaster={[]} filters={{}} setFilters={setFilters} onClear={vi.fn()} />,
    );
    fireEvent.change(screen.getByPlaceholderText("PR-から始まる番号"), { target: { value: "PR-3" } });
    expect(lastUpdate(setFilters)).toEqual({ id: "PR-3" });

    fireEvent.change(screen.getByPlaceholderText("件名キーワード"), { target: { value: "備品" } });
    expect(lastUpdate(setFilters)).toEqual({ title: "備品" });

    fireEvent.change(screen.getByPlaceholderText("品目コード・品目名"), { target: { value: "PRD-2" } });
    expect(lastUpdate(setFilters)).toEqual({ itemKeyword: "PRD-2" });
  });

  it("仕入先と申請者の選択、作成日の期間を、それぞれの条件として更新する", () => {
    const setFilters = vi.fn();
    const { container } = render(
      <PurchaseRequisitionSearchForm
        suppliers={[{ id: "P-1", name: "仕入先A" }] as never}
        userMaster={[{ id: "u1", name: "山田", employeeNumber: "E-1" }] as never}
        filters={{}}
        setFilters={setFilters}
        onClear={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByDisplayValue("全仕入先(すべて)"), { target: { value: "P-1" } });
    expect(lastUpdate(setFilters)).toEqual({ partnerId: "P-1" });

    fireEvent.change(screen.getByDisplayValue("全担当者(すべて)"), { target: { value: "E-1" } });
    expect(lastUpdate(setFilters)).toEqual({ applicantId: "E-1" });

    const dates = container.querySelectorAll('input[type="date"]');
    fireEvent.change(dates[0], { target: { value: "2026-11-01" } });
    expect(lastUpdate(setFilters)).toEqual({ startDate: "2026-11-01" });
    fireEvent.change(dates[1], { target: { value: "2026-11-30" } });
    expect(lastUpdate(setFilters)).toEqual({ endDate: "2026-11-30" });
  });

  it("条件をクリアを押すと onClear を呼ぶ", () => {
    const onClear = vi.fn();
    render(
      <PurchaseRequisitionSearchForm suppliers={[]} userMaster={[]} filters={{}} setFilters={vi.fn()} onClear={onClear} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
