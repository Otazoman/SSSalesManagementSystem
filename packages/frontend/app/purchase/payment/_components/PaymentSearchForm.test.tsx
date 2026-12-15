import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaymentSearchForm } from "./PaymentSearchForm";
import type { PaymentSearchFilters } from "../_types";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

const emptyFilters: PaymentSearchFilters = { id: "", title: "", partnerId: "", startDate: "", endDate: "" };

// TSK-019: PaymentSearchForm のテスト(支払の絞り込み検索。入力は条件の更新へ、クリアは onClear へ渡す)

function lastUpdate(setFilters: ReturnType<typeof vi.fn>) {
  const updater = setFilters.mock.calls.at(-1)?.[0] as (p: Record<string, string>) => Record<string, string>;
  return updater({});
}

describe("PaymentSearchForm", () => {
  it("支払管理コード・支払件名の入力を、それぞれの条件として更新する", () => {
    const setFilters = vi.fn();
    render(<PaymentSearchForm filters={emptyFilters} setFilters={setFilters} onClear={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText("PM-から始まる番号"), { target: { value: "PM-3" } });
    expect(lastUpdate(setFilters)).toEqual({ id: "PM-3" });

    fireEvent.change(screen.getByPlaceholderText("件名キーワード"), { target: { value: "月次" } });
    expect(lastUpdate(setFilters)).toEqual({ title: "月次" });
  });

  // PERF-13: 取引先は候補検索で選んだ ID を条件にする(空欄は全取引先)
  it("支払先は候補検索で選んだ ID を条件にする", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname === "/api/partners") return jsonResponse({ data: [{ id: "P-1", name: "仕入先A", type: "SUPPLIER", status: "active" }], pagination: { total: 1 } });
        return jsonResponse([]);
      }),
    );
    const user = userEvent.setup();
    const setFilters = vi.fn();
    render(
      <SwrTestWrapper>
        <PaymentSearchForm filters={emptyFilters} setFilters={setFilters} onClear={vi.fn()} />
      </SwrTestWrapper>,
    );
    await user.type(screen.getByRole("combobox", { name: "取引先で絞り込み" }), "仕入");
    await user.click(await screen.findByRole("option", { name: "P-1 仕入先A" }));
    expect(lastUpdate(setFilters)).toEqual({ partnerId: "P-1" });
  });

  it("支払日の期間(FROM・TO)を、それぞれの条件として更新する", () => {
    const setFilters = vi.fn();
    const { container } = render(<PaymentSearchForm filters={emptyFilters} setFilters={setFilters} onClear={vi.fn()} />);

    const dates = container.querySelectorAll('input[type="date"]');
    fireEvent.change(dates[0], { target: { value: "2026-11-01" } });
    expect(lastUpdate(setFilters)).toEqual({ startDate: "2026-11-01" });
    fireEvent.change(dates[1], { target: { value: "2026-11-30" } });
    expect(lastUpdate(setFilters)).toEqual({ endDate: "2026-11-30" });
  });

  it("条件をクリアを押すと onClear を呼ぶ", () => {
    const onClear = vi.fn();
    render(<PaymentSearchForm filters={emptyFilters} setFilters={vi.fn()} onClear={onClear} />);
    fireEvent.click(screen.getByRole("button", { name: "🧹 条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
