import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { AnalyticsAbcRow } from "shared/analytics/inventory";
import { ABC_CLASS_COLORS } from "../../_shared/charts/chart-palette";
import { AbcParetoPanel, buildParetoItems, PARETO_MAX_BARS } from "./AbcParetoPanel";

function row(index: number, itemName: string, netAmount: number, classification: AnalyticsAbcRow["classification"]): AnalyticsAbcRow {
  return {
    rank: index + 1,
    itemId: `ITEM-${index}`,
    itemName,
    saleAmount: netAmount,
    returnAmount: 0,
    discountAmount: 0,
    correctionAmount: 0,
    netAmount,
    cumulativeShare: 0,
    classification,
  };
}

const ROWS: AnalyticsAbcRow[] = [
  row(0, "品目A", 700, "A"),
  row(1, "品目B", 200, "B"),
  row(2, "品目C", 100, "C"),
  row(3, "赤字", -50, "C"),
];

// 棒の色(SVG の rect の fill。値の大きい順)
const barFills = (container: HTMLElement, label: string) =>
  Array.from(container.querySelectorAll(`svg[aria-label="${label}"] rect`)).map((r) => r.getAttribute("fill"));

describe("ABC分析のパレート図の棒の色(区分ごと)", () => {
  it("棒は区分(A・B・C)の色で塗り、凡例に A・B・C を出す。純額が 0 以下の品目は描かない", () => {
    const { container } = render(<AbcParetoPanel rows={ROWS} basis="sales" />);
    expect(barFills(container, "品目別の純売上のパレート図")).toEqual([
      ABC_CLASS_COLORS.A,
      ABC_CLASS_COLORS.B,
      ABC_CLASS_COLORS.C,
    ]);
    const legend = Array.from(container.querySelectorAll("ul li")).map((li) => li.textContent);
    expect(legend).toEqual(expect.arrayContaining(["A", "B", "C"]));
  });

  it("30 品目を超える分の「その他」の棒は C の色で塗る", () => {
    // 残りの品目は小さい値にして、「その他」の棒が並べ替えで前に出ないようにする
    const many = Array.from({ length: PARETO_MAX_BARS + 2 }, (_, i) =>
      row(i, `品目${i}`, i < PARETO_MAX_BARS ? 1000 - i : 1, i < 5 ? "A" : "B"),
    );
    const { container } = render(<AbcParetoPanel rows={many} basis="sales" />);
    const fills = barFills(container, "品目別の純売上のパレート図");
    expect(fills).toHaveLength(PARETO_MAX_BARS + 1);
    expect(fills[0]).toBe(ABC_CLASS_COLORS.A);
    expect(fills[PARETO_MAX_BARS - 1]).toBe(ABC_CLASS_COLORS.B);
    expect(fills[PARETO_MAX_BARS]).toBe(ABC_CLASS_COLORS.C);
    expect(screen.getByText(/残り 2 品目は「その他」にまとめています/)).toBeInTheDocument();
  });

  it("buildParetoItems は「その他」の区分を C にし、件数と合計を正しく出す", () => {
    const many = Array.from({ length: PARETO_MAX_BARS + 1 }, (_, i) => row(i, `品目${i}`, 10, "A"));
    const { items, otherCount } = buildParetoItems(many);
    expect(otherCount).toBe(1);
    expect(items[items.length - 1]).toEqual({ label: "その他(1 品目)", value: 10, classification: "C" });
  });

  it("仕入を基準にすると、見出し・aria-label・説明の名前が純仕入になる", () => {
    const { container } = render(<AbcParetoPanel rows={ROWS} basis="purchases" />);
    expect(screen.getByText("純仕入のパレート図")).toBeInTheDocument();
    expect(barFills(container, "品目別の純仕入のパレート図")).toHaveLength(3);
    expect(screen.getByText("純仕入がプラスの品目を表示しています(0 以下の品目は表に残ります)。")).toBeInTheDocument();
  });

  it("「その他」の合計が上位のどの品目より大きくても、棒の右端に残り、累計の最後は 100%", () => {
    // 上位 30 品目の値は小さく、残りの 2 品目(各 1000)を合わせた「その他」(2000)が最大になる
    const many = Array.from({ length: PARETO_MAX_BARS + 2 }, (_, i) =>
      row(i, `品目${i}`, i < PARETO_MAX_BARS ? 100 - i : 1000, "A"),
    );
    const { container } = render(<AbcParetoPanel rows={many} basis="sales" />);
    const titles = Array.from(container.querySelectorAll('svg[aria-label="品目別の純売上のパレート図"] rect > title')).map((t) => t.textContent);
    expect(titles[titles.length - 1]).toBe("その他(2 品目) 純売上: 2,000円");
    expect(titles[0]).toBe("品目0 純売上: 100円");
    const fills = barFills(container, "品目別の純売上のパレート図");
    expect(fills[fills.length - 1]).toBe(ABC_CLASS_COLORS.C);
    const dots = Array.from(container.querySelectorAll('svg[aria-label="品目別の純売上のパレート図"] circle > title')).map((t) => t.textContent);
    expect(dots[dots.length - 1]).toBe("その他(2 品目) 累計: 100.0%");
  });

  it("純額がプラスの品目が無ければ、パレート図は出さない", () => {
    const { container } = render(<AbcParetoPanel rows={[row(0, "赤字", -10, "C")]} basis="sales" />);
    expect(container.querySelector("svg")).toBeNull();
  });
});
