import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PurchaseRecognitionSearchForm } from "./PurchaseRecognitionSearchForm";
import type { PurchaseRecognitionSearchFilters } from "../_types";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";

// PERF-13: 仕入先・品目は候補検索(keyword 付き)で選ぶ。名前は by-ids で読む
const partner = { id: "P-1", name: "仕入先A", type: "SUPPLIER", status: "active" };
const product = { id: "PRD-1", name: "部品A", baseUnitCode: "PCS", taxCategoryCode: "TAX_10" };
function stubSearchApi() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
      // 担当者(PERF-15): 無効な社員も過去の仕入を探せるよう、候補に出す
      if (url.pathname === "/api/users" || url.pathname === "/api/users/by-ids") return json([{ id: "u1", employeeNumber: "E-1", name: "山田", isActive: false }]);
      if (url.pathname === "/api/partners") return json({ data: [partner], pagination: { total: 1 } });
      if (url.pathname === "/api/products") return json({ data: [product], pagination: { total: 1 } });
      return json([]);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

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
  // 担当者は全件を読まず、候補検索で選ぶ(PERF-15)
  stubSearchApi();
  render(
    <SwrTestWrapper>
      <PurchaseRecognitionSearchForm
        filters={emptyFilters}
        setFilters={setFilters}
        onClear={onClear}
      />
    </SwrTestWrapper>,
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

  it("仕入先は候補検索で選んだ ID を条件にする(空欄は全仕入先)", async () => {
    stubSearchApi();
    const user = userEvent.setup();
    const { setFilters } = renderForm();
    await user.type(screen.getByRole("combobox", { name: "仕入先で絞り込み" }), "仕入");
    await user.click(await screen.findByRole("option", { name: "P-1 仕入先A" }));
    expect(lastUpdate(setFilters)).toEqual({ partnerId: "P-1" });
  });

  it("伝票種別・自社担当者の選択を、それぞれの条件として更新する", async () => {
    const { setFilters } = renderForm();
    fireEvent.change(screen.getByDisplayValue("全種別(すべて)"), { target: { value: "CORRECTION" } });
    expect(lastUpdate(setFilters)).toEqual({ documentType: "CORRECTION" });

    fireEvent.change(screen.getByRole("combobox", { name: "自社担当者" }), { target: { value: "山" } });
    fireEvent.click(await screen.findByRole("option", { name: "山田(E-1)" }));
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

  it("含まれる品目は自由入力の一部一致で絞り込む(候補の一覧は出さない。バックエンドは品目名の一部一致)", () => {
    const { setFilters } = renderForm();
    const input = screen.getByPlaceholderText("品目名の一部で検索");
    expect(input).toHaveAttribute("type", "text");
    expect(screen.queryByRole("combobox", { name: "含まれる品目で絞り込み" })).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "部品" } });
    expect(lastUpdate(setFilters)).toEqual({ itemName: "部品" });
  });

  it("条件をクリアを押すと onClear を呼ぶ", () => {
    const { onClear } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
