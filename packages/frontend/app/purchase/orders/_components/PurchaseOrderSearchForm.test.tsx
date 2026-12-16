import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PurchaseOrderSearchForm } from "./PurchaseOrderSearchForm";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** PERF-13: 仕入先は候補検索・by-ids で読む(P-1 仕入先A) */
function stubPartnerApi() {
  const spy = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    // 担当者(PERF-15): 無効な社員も過去の発注を探せるよう、候補に出す(状態は all)
    if (url.pathname === "/api/users" || url.pathname === "/api/users/by-ids") return jsonResponse([{ id: "u1", employeeNumber: "E-1", name: "山田", isActive: false }]);
    if (url.pathname === "/api/partners/by-ids") return jsonResponse([{ id: "P-1", name: "仕入先A", type: "SUPPLIER", status: "active" }]);
    if (url.pathname === "/api/partners") {
      return jsonResponse({ data: [{ id: "P-1", name: "仕入先A", type: "SUPPLIER", status: "active" }], pagination: { total: 1 } });
    }
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

// TSK-019: PurchaseOrderSearchForm のテスト(発注の絞り込み検索。各項目の入力・選択は条件の更新へ、「注残のみ」の箱は "true" か空の値へ、クリアは onClear へ渡す)

function lastUpdate(setFilters: ReturnType<typeof vi.fn>) {
  const updater = setFilters.mock.calls.at(-1)?.[0] as (p: Record<string, string>) => Record<string, string>;
  return updater({});
}

function renderForm(setFilters = vi.fn(), onClear = vi.fn()) {
  // 担当者は全件を読まず、候補検索で選ぶ(PERF-15)
  stubPartnerApi();
  render(
    <PurchaseOrderSearchForm
      filters={{}}
      setFilters={setFilters}
      onClear={onClear}
    />,
    { wrapper: SwrTestWrapper },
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

  it("仕入先は候補検索で選んだ ID を条件にし、クリアすると空(全仕入先)に戻す", async () => {
    stubPartnerApi();
    const user = userEvent.setup();
    const setFilters = vi.fn();
    render(
      <PurchaseOrderSearchForm
        filters={{ partnerId: "P-1" }}
        setFilters={setFilters}
        onClear={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByDisplayValue("P-1 仕入先A")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "クリア" }));
    expect(lastUpdate(setFilters)).toEqual({ partnerId: "" });
  });

  it("仕入先の候補を選ぶと、その ID を条件として更新する", async () => {
    stubPartnerApi();
    const user = userEvent.setup();
    const { setFilters } = renderForm();
    await user.type(screen.getByRole("combobox", { name: "仕入先で絞り込み" }), "仕入");
    await user.click(await screen.findByRole("option", { name: "P-1 仕入先A" }));
    expect(lastUpdate(setFilters)).toEqual({ partnerId: "P-1" });
  });

  it("担当者・前払の取引の選択を、それぞれの条件として更新する", async () => {
    const { setFilters } = renderForm();

    fireEvent.change(screen.getByRole("combobox", { name: "担当者" }), { target: { value: "山" } });
    fireEvent.click(await screen.findByRole("option", { name: "山田(E-1)" }));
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
