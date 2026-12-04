import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseOrderSearchForm } from "./PurchaseOrderSearchForm";

// TSK-019: PurchaseOrderSearchForm のテスト(発注の絞り込み検索。各項目の入力・選択は条件の更新へ、「注残のみ」の箱は "true" か空の値へ、クリアは onClear へ渡す)

function lastUpdate(setFilters: ReturnType<typeof vi.fn>) {
  const updater = setFilters.mock.calls.at(-1)?.[0] as (p: Record<string, string>) => Record<string, string>;
  return updater({});
}

function renderForm(setFilters = vi.fn(), onClear = vi.fn()) {
  render(
    <PurchaseOrderSearchForm
      suppliers={[{ id: "P-1", name: "仕入先A" }] as never}
      userMaster={[{ id: "u1", name: "山田", employeeNumber: "E-1" }] as never}
      filters={{}}
      setFilters={setFilters}
      onClear={onClear}
    />,
  );
  return { setFilters, onClear };
}

describe("PurchaseOrderSearchForm", () => {
  it("発注番号・件名・品目の入力を、それぞれの条件として更新する", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByPlaceholderText("PO-から始まる番号"), { target: { value: "PO-4" } });
    expect(lastUpdate(setFilters)).toEqual({ id: "PO-4" });

    fireEvent.change(screen.getByPlaceholderText("件名キーワード"), { target: { value: "備品" } });
    expect(lastUpdate(setFilters)).toEqual({ title: "備品" });

    fireEvent.change(screen.getByPlaceholderText("品目コード・品目名"), { target: { value: "PRD-1" } });
    expect(lastUpdate(setFilters)).toEqual({ itemKeyword: "PRD-1" });
  });

  it("仕入先・担当者・前払の取引の選択を、それぞれの条件として更新する", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByDisplayValue("全仕入先(すべて)"), { target: { value: "P-1" } });
    expect(lastUpdate(setFilters)).toEqual({ partnerId: "P-1" });

    fireEvent.change(screen.getByDisplayValue("全担当者(すべて)"), { target: { value: "E-1" } });
    expect(lastUpdate(setFilters)).toEqual({ personEmployeeNumber: "E-1" });

    fireEvent.change(screen.getByLabelText("前払の取引(REQ-030)"), { target: { value: "UNSETTLED" } });
    expect(lastUpdate(setFilters)).toEqual({ advanceStatus: "UNSETTLED" });
  });

  it("注残のみの箱を入れると、'true' の値で条件を更新する", () => {
    const { setFilters } = renderForm();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(lastUpdate(setFilters)).toEqual({ hasUnrecognizedPurchase: "true" });
  });

  it("作成日の期間(FROM・TO)を条件として更新する", () => {
    const { setFilters } = renderForm();
    const dates = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dates[0], { target: { value: "2026-11-01" } });
    expect(lastUpdate(setFilters)).toEqual({ startDate: "2026-11-01" });
    fireEvent.change(dates[1], { target: { value: "2026-11-30" } });
    expect(lastUpdate(setFilters)).toEqual({ endDate: "2026-11-30" });
  });

  it("条件をクリアを押すと onClear を呼ぶ", () => {
    const { onClear } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
