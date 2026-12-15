import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BillingSearchForm } from "./BillingSearchForm";
import type { BillingSearchFilters } from "../_types";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

afterEach(() => resetMasterByIdsForTests());

const emptyFilters: BillingSearchFilters = { id: "", title: "", partnerId: "", startDate: "", endDate: "" };

// TSK-019: BillingSearchForm のテスト(入力内容が絞り込みへ反映される・取引先の選択肢・条件のクリア)

function renderForm(filters: Partial<BillingSearchFilters> = {}) {
  const setFilters = vi.fn();
  const onClear = vi.fn();
  // 請求先は候補検索(PERF-13)。候補は by-ids・検索の応答で出す
  const spy = stubMasterByIds({
    partners: [
      { id: "P-1", name: "取引先1" },
      { id: "P-2", name: "休止先" },
    ],
  });
  render(
    <BillingSearchForm
      filters={{ ...emptyFilters, ...filters }}
      setFilters={setFilters}
      onClear={onClear}
    />,
    { wrapper: SwrTestWrapper },
  );
  return { setFilters, onClear, spy };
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

  it("請求先を選ぶと、その取引先で絞り込む", async () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByLabelText("請求先"), { target: { value: "取" } });
    fireEvent.click(await screen.findByRole("option", { name: "P-1 取引先1" }));
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", partnerId: "P-1" });
  });

  it("請求日の期間を入力すると、開始日・終了日を反映する", () => {
    const { setFilters } = renderForm();
    const dates = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dates[0], { target: { value: "2026-09-01" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", startDate: "2026-09-01" });
  });

  it("請求先の候補は、停止中を含む全ての状態の取引先を検索する(全件は読まない)", async () => {
    const { spy } = renderForm();
    fireEvent.change(screen.getByLabelText("請求先"), { target: { value: "先" } });
    expect(await screen.findByRole("option", { name: "P-2 休止先" })).toBeInTheDocument();
    const urls = spy.mock.calls.map((c) => decodeURIComponent(String(c[0])));
    const searchUrl = urls.find((u) => u.includes("keyword=先")) ?? "";
    expect(searchUrl).toContain("/api/partners?");
    expect(searchUrl).toContain("types=CUSTOMER,BOTH");
    expect(searchUrl).toContain("statuses=active,temporary,suspended");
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
