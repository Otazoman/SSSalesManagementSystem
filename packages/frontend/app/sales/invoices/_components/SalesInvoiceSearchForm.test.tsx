import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SalesInvoiceSearchForm } from "./SalesInvoiceSearchForm";
import type { SalesInvoiceSearchFilters } from "../_types";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

afterEach(() => resetMasterByIdsForTests());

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
  // 取引先・品目は全件を読まず、候補検索で選ぶ(PERF-13)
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
    <SalesInvoiceSearchForm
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

describe("SalesInvoiceSearchForm: 条件のクリア", () => {
  it("条件をクリアを押すと、クリアを呼ぶ", () => {
    const { onClear } = renderForm({ id: "UR-1" });
    expect(screen.getByPlaceholderText("UR-から始まる番号")).toHaveValue("UR-1");
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe("SalesInvoiceSearchForm: 取引先と品目の候補検索(PERF-13)", () => {
  it("取引先を候補から選ぶと、そのIDで絞り込む", async () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByLabelText("取引先"), { target: { value: "取" } });
    fireEvent.click(await screen.findByRole("option", { name: "P-1 取引先1" }));
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", partnerId: "P-1" });
  });

  it("含まれる品目は名前の一部を入力でき、候補は出さず、入力した文字で品目名を絞り込む", () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByLabelText("含まれる品目"), { target: { value: "品目" } });
    expect(appliedFilters(setFilters)).toEqual({ keep: "x", itemName: "品目" });
    expect(screen.queryByRole("option", { name: "PRD-1 品目A" })).toBeNull();
  });
});
