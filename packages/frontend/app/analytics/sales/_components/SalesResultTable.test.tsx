import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { SalesAnalyticsResponse, SalesAnalyticsRow } from "shared/analytics/sales";
import { SalesResultTable } from "./SalesResultTable";

const amounts = {
  sales: 800,
  returns: -200,
  discounts: 0,
  corrections: -30,
  netSales: 570,
  cost: 375,
  grossProfit: 195,
  grossMargin: 0.342,
  costUnknownSales: 0,
  costUnknownCount: 0,
  previousNetSales: null,
  changeRate: null,
};

const row = (key: string, name: string, netSales: number, count: number): SalesAnalyticsRow => ({
  key,
  name,
  ...amounts,
  netSales,
  count,
});

function resultOf(rows: SalesAnalyticsRow[], totalNet: number, totalCount: number): SalesAnalyticsResponse {
  return {
    groupBy: "partner",
    from: "2026-04-01",
    to: "2026-06-30",
    compare: false,
    previousFrom: null,
    previousTo: null,
    rows,
    totals: { ...amounts, netSales: totalNet, count: totalCount },
  };
}

/** 表の行(名称の文字で探す)の、セルの文字を並べて返す */
function cellsOf(name: string): string[] {
  const tr = screen.getByText(name).closest("tr");
  if (!tr) throw new Error(`行が見つからない: ${name}`);
  return Array.from(tr.querySelectorAll("td")).map((td) => td.textContent ?? "");
}

describe("売上の分析の表", () => {
  it("件数の列は純売上と構成比の間に出し、行と合計に伝票の数を出す", () => {
    render(<SalesResultTable result={resultOf([row("P-1", "得意先A", 570, 3)], 570, 6)} />);

    const headers = Array.from(screen.getByRole("table").querySelectorAll("thead th")).map((th) => th.textContent);
    const at = headers.indexOf("件数");
    expect(at).toBeGreaterThan(-1);
    expect(headers[at - 1]).toBe("純売上");
    expect(headers[at + 1]).toBe("構成比");

    // 得意先A: 名称・売上・返品・値引・訂正・純売上の後に件数(3)、構成比は 100.0%
    const cells = cellsOf("得意先A");
    expect(cells[6]).toBe("3");
    expect(cells[7]).toBe("100.0%");
    // 合計の件数は行の件数の和ではなく、表の合計の値(6)
    const totalCells = cellsOf("合計");
    expect(totalCells[6]).toBe("6");
  });

  it("純売上がマイナスの行の構成比は、負の割合を文字で出し、棒は 0 にする", () => {
    // 合計の純売上 570 に対して −50 → −8.8%
    render(
      <SalesResultTable
        result={resultOf([row("P-1", "得意先A", 570, 3), row("P-2", "得意先B", -50, 1)], 570, 4)}
      />,
    );
    const cells = cellsOf("得意先B");
    expect(cells[7]).toBe("-8.8%");

    const tr = screen.getByText("得意先B").closest("tr");
    const bar = tr?.querySelector("div.bg-primary") as HTMLElement;
    expect(bar.style.width).toBe("0%");

    // 正の行の棒は割合どおり(100% は 100%)
    const positiveBar = screen.getByText("得意先A").closest("tr")?.querySelector("div.bg-primary") as HTMLElement;
    expect(positiveBar.style.width).toBe("100%");
  });

  it("合計の純売上が 0 以下なら、構成比はすべて「-」で、棒は出さない(幅 0)", () => {
    render(<SalesResultTable result={resultOf([row("P-1", "得意先A", -100, 1)], -100, 1)} />);
    expect(cellsOf("得意先A")[7]).toBe("-");
    expect(cellsOf("合計")[7]).toBe("-");
    const bar = screen.getByText("得意先A").closest("tr")?.querySelector("div.bg-primary") as HTMLElement;
    expect(bar.style.width).toBe("0%");
  });
});
