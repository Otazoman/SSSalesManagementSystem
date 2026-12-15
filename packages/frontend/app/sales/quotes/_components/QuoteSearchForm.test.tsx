import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QuoteSearchForm } from "./QuoteSearchForm";
import type { QuoteSearchFilters } from "../_types";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

afterEach(() => resetMasterByIdsForTests());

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

// 取引先・品目は全件を読まず、候補検索で選ぶ(PERF-13)
function renderForm(filters: Partial<QuoteSearchFilters> = {}) {
  const setFilters = vi.fn();
  const onClear = vi.fn();
  const spy = stubMasterByIds({
    partners: [{ id: "P-1", name: "取引先1", status: "active", type: "CUSTOMER" }],
    products: [{ id: "PRD-1", name: "品目A" }],
    // 担当者は全件を読まず、候補検索と by-ids で読む(PERF-15)。過去の見積の担当者(無効)も候補に出す
    users: [
      { id: "E-1", employeeNumber: "E-1", name: "営業太郎", isActive: true },
      { id: "E-9", employeeNumber: "E-9", name: "退職花子", isActive: false },
    ],
  });
  render(
    <QuoteSearchForm
      filters={{ ...emptyFilters, ...filters }}
      setFilters={setFilters}
      onClear={onClear}
    />,
    { wrapper: SwrTestWrapper },
  );
  return { setFilters, onClear, spy };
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

  it("含まれる品目は名前の一部を入力でき、候補は出さず、入力した文字で品目名を絞り込む", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByLabelText("含まれる品目"), { target: { value: "品目" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", itemName: "品目" });
    expect(screen.queryByRole("option", { name: "PRD-1 品目A" })).toBeNull();
  });

  it("取引先は候補から選ぶと、そのIDで絞り込む", async () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByLabelText("取引先"), { target: { value: "取" } });
    fireEvent.click(await screen.findByRole("option", { name: "P-1 取引先1" }));
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", partnerId: "P-1" });
  });

  it("自社担当者は社員番号で絞り込む(候補から選ぶと従業員番号の完全一致)", async () => {
    const { setFilters, spy } = renderForm();
    fireEvent.change(screen.getByLabelText("自社担当者"), { target: { value: "営業" } });
    fireEvent.click(await screen.findByRole("option", { name: "営業太郎(E-1)" }));
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", salesPerson: "E-1" });
    // 過去の見積の担当者を探せるよう、状態は「すべて」で候補を読む
    const userUrls = spy.mock.calls.map((c) => new URL(String(c[0]), "http://localhost")).filter((u) => u.pathname === "/api/users");
    expect(userUrls.length).toBeGreaterThan(0);
    expect(userUrls.every((u) => u.searchParams.get("status") === "all")).toBe(true);
  });

  it("自社担当者の候補は、無効な担当者も名前と社員番号で出す", async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText("自社担当者"), { target: { value: "退職" } });
    expect(await screen.findByRole("option", { name: "退職花子(E-9)" })).toBeInTheDocument();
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
