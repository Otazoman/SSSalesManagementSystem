import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRecognitionSearchForm } from "./PurchaseRecognitionSearchForm";
import type { PurchaseRecognitionSearchFilters } from "../_types";

const emptyFilters: PurchaseRecognitionSearchFilters = {
  id: "",
  title: "",
  partnerId: "",
  itemName: "",
  documentType: "",
  startDate: "",
  endDate: "",
  purchasePerson: "",
};

// TSK-019: PurchaseRecognitionSearchForm のテスト(仕入一覧の絞り込み検索。入力は setFilters(更新関数)へ、クリアは onClear へ渡す)

// 最後に渡された更新関数を、前の条件に当てて新しい条件を得る
function lastUpdate(setFilters: ReturnType<typeof vi.fn>, prev: Record<string, string> = {}) {
  const updater = setFilters.mock.calls.at(-1)?.[0] as (p: Record<string, string>) => Record<string, string>;
  return updater(prev);
}

function renderForm(setFilters = vi.fn(), onClear = vi.fn()) {
  render(
    <PurchaseRecognitionSearchForm
      partners={[{ id: "P-1", name: "仕入先A" }] as never}
      products={[{ id: "PRD-1", name: "部品A" }] as never}
      userMaster={[{ id: "u1", name: "山田", employeeNumber: "E-1" }] as never}
      filters={emptyFilters}
      setFilters={setFilters}
      onClear={onClear}
    />,
  );
  return { setFilters, onClear };
}

describe("PurchaseRecognitionSearchForm", () => {
  it("管理コード・件名の入力を、その項目の条件として更新する", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByPlaceholderText("SR-から始まる番号"), { target: { value: "SR-12" } });
    expect(lastUpdate(setFilters)).toEqual({ id: "SR-12" });

    fireEvent.change(screen.getByPlaceholderText("件名キーワード"), { target: { value: "定期" } });
    expect(lastUpdate(setFilters)).toEqual({ title: "定期" });
  });

  it("伝票種別・仕入先・自社担当者の選択を、それぞれの条件として更新する", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByDisplayValue("全種別(すべて)"), { target: { value: "CORRECTION" } });
    expect(lastUpdate(setFilters)).toEqual({ documentType: "CORRECTION" });

    fireEvent.change(screen.getByDisplayValue("全仕入先(すべて)"), { target: { value: "P-1" } });
    expect(lastUpdate(setFilters)).toEqual({ partnerId: "P-1" });

    fireEvent.change(screen.getByDisplayValue("全自社担当者(すべて)"), { target: { value: "E-1" } });
    expect(lastUpdate(setFilters)).toEqual({ purchasePerson: "E-1" });
  });

  it("作成日の期間(FROM・TO)を条件として更新する", () => {
    const { setFilters } = renderForm();
    const dates = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dates[0], { target: { value: "2026-11-01" } });
    expect(lastUpdate(setFilters)).toEqual({ startDate: "2026-11-01" });
    fireEvent.change(dates[1], { target: { value: "2026-11-30" } });
    expect(lastUpdate(setFilters)).toEqual({ endDate: "2026-11-30" });
  });

  it("品目の候補(datalist)に品目マスタを出し、入力を itemName の条件として更新する", () => {
    const { setFilters } = renderForm();
    const option = document.querySelector("#search-product-options option");
    expect(option).toHaveValue("部品A");
    expect(option?.textContent).toBe("[PRD-1] 部品A");

    fireEvent.change(screen.getByPlaceholderText("品目名を入力または選択"), { target: { value: "部品" } });
    expect(lastUpdate(setFilters)).toEqual({ itemName: "部品" });
  });

  it("条件をクリアを押すと onClear を呼ぶ", () => {
    const { onClear } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
