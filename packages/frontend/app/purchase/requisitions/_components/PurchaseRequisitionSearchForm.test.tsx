import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PurchaseRequisitionSearchForm } from "./PurchaseRequisitionSearchForm";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** PERF-13: 仕入先は候補検索(keyword 付き)と by-ids で読む(P-1 仕入先A) */
function stubPartnerApi() {
  const spy = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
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

// TSK-019: PurchaseRequisitionSearchForm のテスト(購買申請の絞り込み検索。入力は条件の更新関数へ、クリアは onClear へ渡す)

function lastUpdate(setFilters: ReturnType<typeof vi.fn>) {
  const updater = setFilters.mock.calls.at(-1)?.[0] as (p: Record<string, string>) => Record<string, string>;
  return updater({});
}

/** 担当者は全件を読まず、候補検索と by-ids で従業員番号から読む(PERF-15)。その応答を返す */
function stubUsers(rows: { id: string; employeeNumber: string; name: string; isActive: boolean }[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(rows), { status: 200, headers: { "Content-Type": "application/json" } })),
  );
}

describe("PurchaseRequisitionSearchForm", () => {
  it("申請番号・件名・品目の入力を、それぞれの条件として更新する", () => {
    const setFilters = vi.fn();
    render(
      <PurchaseRequisitionSearchForm filters={{}} setFilters={setFilters} onClear={vi.fn()} />,
    );
    fireEvent.change(screen.getByPlaceholderText("PR-から始まる番号"), { target: { value: "PR-3" } });
    expect(lastUpdate(setFilters)).toEqual({ id: "PR-3" });

    fireEvent.change(screen.getByPlaceholderText("件名キーワード"), { target: { value: "備品" } });
    expect(lastUpdate(setFilters)).toEqual({ title: "備品" });

    fireEvent.change(screen.getByPlaceholderText("品目コード・品目名"), { target: { value: "PRD-2" } });
    expect(lastUpdate(setFilters)).toEqual({ itemKeyword: "PRD-2" });
  });

  it("仕入先は候補検索で選んだ ID を条件にし、クリアすると空(全仕入先)に戻す", async () => {
    stubPartnerApi();
    const user = userEvent.setup();
    const setFilters = vi.fn();
    const { rerender } = render(
      <PurchaseRequisitionSearchForm filters={{}} setFilters={setFilters} onClear={vi.fn()} />,
    );
    await user.type(screen.getByRole("combobox", { name: "仕入先で絞り込み" }), "仕入");
    await user.click(await screen.findByRole("option", { name: "P-1 仕入先A" }));
    expect(lastUpdate(setFilters)).toEqual({ partnerId: "P-1" });

    rerender(
      <PurchaseRequisitionSearchForm filters={{ partnerId: "P-1" }} setFilters={setFilters} onClear={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByDisplayValue("P-1 仕入先A")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "クリア" }));
    expect(lastUpdate(setFilters)).toEqual({ partnerId: "" });
  });

  it("申請者の選択と作成日の期間を、それぞれの条件として更新する", async () => {
    stubUsers([{ id: "u1", employeeNumber: "E-1", name: "山田", isActive: false }]);
    const setFilters = vi.fn();
    const { container } = render(
      <PurchaseRequisitionSearchForm
        filters={{}}
        setFilters={setFilters}
        onClear={vi.fn()}
      />,
      { wrapper: SwrTestWrapper },
    );

    // 申請者は候補検索で選ぶ(過去の申請者を探すため、無効な社員も候補に出す・PERF-15)
    fireEvent.change(screen.getByRole("combobox", { name: "自社担当者(申請者)" }), { target: { value: "山" } });
    fireEvent.click(await screen.findByRole("option", { name: "山田(E-1)" }));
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
      <PurchaseRequisitionSearchForm filters={{}} setFilters={vi.fn()} onClear={onClear} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
