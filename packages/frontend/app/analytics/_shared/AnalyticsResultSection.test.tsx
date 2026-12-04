import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { AnalyticsResultSection, ANALYTICS_CHART_TOP_N } from "./AnalyticsResultSection";
import type { AnalyticsColumn } from "./analytics-columns";

interface Amounts {
  amount: number;
  previousAmount: number | null;
}

const columns: AnalyticsColumn<Amounts>[] = [{ label: "金額", kind: "number", value: (a) => a.amount }];
const chart = {
  valueLabel: "受注金額",
  compareLabel: "前年の受注金額",
  value: (a: Amounts) => a.amount,
  previous: (a: Amounts) => a.previousAmount,
};

function resultWith(rowCount: number, groupBy = "partner") {
  const rows = Array.from({ length: rowCount }, (_, i) => ({
    key: `K-${i}`,
    name: `取引先${i}`,
    amount: (i + 1) * 100,
    previousAmount: null,
  }));
  return {
    groupBy,
    from: "2026-04-01",
    to: "2026-06-30",
    compare: false,
    previousFrom: null,
    previousTo: null,
    rows,
    totals: { amount: rows.reduce((s, r) => s + r.amount, 0), previousAmount: null },
  };
}

const baseProps = { groupLabel: "取引先別", columns, chart, note: "補足の説明", emptyMessage: "該当なし" };

describe("AnalyticsResultSection", () => {
  it("0 件の時は案内だけを出し、表とグラフは出さない", () => {
    const { container } = render(<AnalyticsResultSection {...baseProps} result={resultWith(0)} />);
    expect(screen.getByText("該当なし")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("月別以外で 20 件を超えたら、金額の大きい順の上位 20 件だけをグラフに描き、表は全件を出す", () => {
    const { container } = render(
      <AnalyticsResultSection {...baseProps} result={resultWith(ANALYTICS_CHART_TOP_N + 5)} />,
    );
    expect(container.querySelectorAll("svg rect")).toHaveLength(ANALYTICS_CHART_TOP_N);
    expect(screen.getByText(/上位 20 件を表示しています\(全 25 件/)).toBeInTheDocument();
    // 表は全件(最後の行の名前まで出る)
    expect(screen.getByRole("table").textContent).toContain("取引先24");
    // グラフは大きい順なので、最初の棒は最大の金額
    expect(container.querySelector("svg rect > title")?.textContent).toBe("取引先24 受注金額: 2,500円");
  });

  it("月別の時は件数に関係なく、すべての行をグラフに描き、上位の注記は出さない", () => {
    const { container } = render(
      <AnalyticsResultSection {...baseProps} result={resultWith(ANALYTICS_CHART_TOP_N + 5, "month")} />,
    );
    expect(container.querySelectorAll("svg rect")).toHaveLength(ANALYTICS_CHART_TOP_N + 5);
    expect(screen.queryByText(/上位 20 件/)).toBeNull();
  });

  it("期間の見出しと、結果の下の補足を出す", () => {
    render(<AnalyticsResultSection {...baseProps} result={resultWith(2)} />);
    expect(screen.getByText(/2026-04-01 〜 2026-06-30\(集計の単位: 取引先別\)/)).toBeInTheDocument();
    expect(screen.getByText("補足の説明")).toBeInTheDocument();
  });
});
