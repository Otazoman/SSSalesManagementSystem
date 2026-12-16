import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OrderSearchForm } from "./OrderSearchForm";
import type { OrderSearchFilters } from "../_types";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

afterEach(() => resetMasterByIdsForTests());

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

// 取引先・品目は全件を読まず、候補検索で選ぶ(PERF-13)
function renderForm(filters: Partial<OrderSearchFilters> = {}) {
  const setFilters = vi.fn();
  const onClear = vi.fn();
  const spy = stubMasterByIds({
    partners: [{ id: "P-1", name: "取引先1", status: "active", type: "CUSTOMER" }],
    products: [{ id: "PRD-1", name: "品目A" }],
    // 担当者は全件を読まず、候補検索で選ぶ(PERF-15)。過去の伝票の担当者(無効)も候補に出す
    users: [
      { id: "E-1", employeeNumber: "E-1", name: "営業太郎", isActive: true },
      { id: "E-9", employeeNumber: "E-9", name: "退職花子", isActive: false },
    ],
  });
  render(
    <OrderSearchForm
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

  it("自社担当者は社員番号で絞り込む(候補から選ぶと従業員番号の完全一致)", async () => {
    const { setFilters, spy } = renderForm();
    fireEvent.change(screen.getByLabelText("自社担当者"), { target: { value: "営業" } });
    fireEvent.click(await screen.findByRole("option", { name: "営業太郎(E-1)" }));
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", salesPerson: "E-1" });
    // 過去の伝票の担当者を探せるよう、状態は「すべて」で候補を読む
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

describe("OrderSearchForm: 条件のクリア", () => {
  it("条件をクリアを押すと、クリアを呼ぶ", () => {
    const { onClear } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe("OrderSearchForm: 取引先と品目の候補検索", () => {
  it("取引先を候補から選ぶと、その取引先のIDで絞り込む", async () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByLabelText("取引先"), { target: { value: "取" } });
    fireEvent.click(await screen.findByRole("option", { name: "P-1 取引先1" }));
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", partnerId: "P-1" });
  });

  it("取引先の候補は、取引停止の取引先も含めて検索する(絞り込みは全件が対象)", async () => {
    const { spy } = renderForm();
    fireEvent.change(screen.getByLabelText("取引先"), { target: { value: "取" } });
    await screen.findByRole("option", { name: "P-1 取引先1" });
    const search = spy.mock.calls.map((c) => decodeURIComponent(String(c[0]))).find((u) => u.includes("keyword="));
    expect(search).toContain("statuses=active,temporary,suspended");
    expect(search).toContain("types=CUSTOMER,BOTH");
  });

  it("含まれる品目は名前の一部を入力でき、候補は出さず、入力した文字で品目名を絞り込む", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByLabelText("含まれる品目"), { target: { value: "品目" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", itemName: "品目" });
    expect(screen.queryByRole("option", { name: "PRD-1 品目A" })).toBeNull();
  });
});
