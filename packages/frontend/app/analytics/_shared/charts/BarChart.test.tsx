import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { BarChart } from "./BarChart";
import { CHART_THEMES, CHART_COLORS } from "./chart-palette";

const DATA = [
  { label: "4月", value: 1000, compareValue: 800 },
  { label: "5月", value: -200, compareValue: null },
  { label: "6月", value: 500, compareValue: 300 },
];

describe("BarChart", () => {
  it("図として読め、説明(aria-label)を持つ", () => {
    render(<BarChart data={DATA} valueLabel="純売上" ariaLabel="月別の純売上" />);
    expect(screen.getByRole("img", { name: "月別の純売上" })).toBeInTheDocument();
  });

  it("系列が 1 つの時は、分類ごとに 1 本の棒と、棒ごとの説明(分類名・金額)", () => {
    const { container } = render(<BarChart data={DATA} valueLabel="純売上" ariaLabel="月別" />);
    expect(container.querySelectorAll("svg rect")).toHaveLength(3);
    const titles = Array.from(container.querySelectorAll("rect > title")).map((t) => t.textContent);
    expect(titles).toEqual(["4月 純売上: 1,000円", "5月 純売上: -200円", "6月 純売上: 500円"]);
    expect(screen.queryByText("前年の純売上")).toBeNull();
  });

  it("比較の系列を指定すると、2本目の棒と凡例を出す。値が無い棒は出さない", () => {
    const { container } = render(
      <BarChart data={DATA} valueLabel="純売上" compareLabel="前年の純売上" ariaLabel="月別" />,
    );
    // 4月(2本)・5月(1本: 前年が無い)・6月(2本)
    expect(container.querySelectorAll("svg rect")).toHaveLength(5);
    expect(screen.getByText("前年の純売上")).toBeInTheDocument();
    const titles = Array.from(container.querySelectorAll("rect > title")).map((t) => t.textContent);
    expect(titles).toContain("4月 前年の純売上: 800円");
  });

  it("目盛りは円の桁区切りで出し、0 を目盛りに含める", () => {
    const { container } = render(
      <BarChart data={[{ label: "年間", value: 1200000 }]} valueLabel="純売上" ariaLabel="年間" />,
    );
    const texts = Array.from(container.querySelectorAll("svg text")).map((t) => t.textContent);
    expect(texts).toContain("0");
    expect(texts).toContain("1,000,000");
  });

  it("負の値は基準線(0)より下へ伸びる棒になる", () => {
    const { container } = render(
      <BarChart data={[{ label: "赤字", value: -100 }, { label: "黒字", value: 100 }]} valueLabel="純売上" ariaLabel="損益" />,
    );
    const [negative, positive] = Array.from(container.querySelectorAll("svg rect")).map((r) => ({
      y: Number(r.getAttribute("y")),
      height: Number(r.getAttribute("height")),
    }));
    // 0 の基準線の位置。正の棒は基準線より上に、負の棒は下に伸びる
    expect(negative.y).toBeGreaterThan(positive.y);
    expect(negative.height).toBeGreaterThan(0);
    expect(positive.height).toBeGreaterThan(0);
  });

  it("データが無ければ何も描かない", () => {
    const { container } = render(<BarChart data={[]} valueLabel="純売上" ariaLabel="空" />);
    expect(container.querySelector("svg")).toBeNull();
  });

  it("文字(目盛り・分類名)は slate-700 以上の濃さの色にする(画面の文字色のルール)", () => {
    const { container } = render(<BarChart data={DATA} valueLabel="純売上" ariaLabel="月別" />);
    const texts = Array.from(container.querySelectorAll("svg text"));
    expect(texts.length).toBeGreaterThan(0);
    for (const t of texts) expect(t.getAttribute("fill")).toBe("#334155");
  });

  it("画面の色(theme)を渡すと、その組の色で棒と凡例を描く。マイナスの棒は赤", () => {
    const { container } = render(
      <BarChart data={DATA} valueLabel="受注金額" compareLabel="前年の受注金額" ariaLabel="月別" theme={CHART_THEMES.sales} />,
    );
    const fills = Array.from(container.querySelectorAll("svg rect")).map((r) => r.getAttribute("fill"));
    // 4月(今年・前年)・5月(今年がマイナス・前年なし)・6月(今年・前年)
    expect(fills).toEqual([
      CHART_THEMES.sales.current,
      CHART_THEMES.sales.previous,
      CHART_COLORS.negative,
      CHART_THEMES.sales.current,
      CHART_THEMES.sales.previous,
    ]);
    // 凡例の色は棒の色と同じ(今年・前年・マイナス)
    const swatches = Array.from(container.querySelectorAll("ul span[aria-hidden='true']")).map(
      (el) => (el as HTMLElement).style.backgroundColor,
    );
    expect(swatches).toEqual(["rgb(5, 150, 105)", "rgb(110, 231, 183)", "rgb(220, 38, 38)"]);
  });

  it("既定(theme を省略)は青の組", () => {
    const { container } = render(<BarChart data={[{ label: "a", value: 10 }]} valueLabel="純売上" ariaLabel="x" />);
    expect(container.querySelector("svg rect")?.getAttribute("fill")).toBe(CHART_THEMES.default.current);
  });

  it("マイナスの棒は、系列によらず赤(負の色)で、凡例にもマイナスの色を出す", () => {
    const { container } = render(
      <BarChart
        data={[{ label: "A", value: -50, compareValue: 40 }, { label: "B", value: 30, compareValue: -20 }]}
        valueLabel="純売上"
        compareLabel="前年"
        ariaLabel="損益"
        theme={CHART_THEMES.orders}
      />,
    );
    const fills = Array.from(container.querySelectorAll("svg rect")).map((r) => r.getAttribute("fill"));
    expect(fills).toEqual([CHART_COLORS.negative, CHART_THEMES.orders.previous, CHART_THEMES.orders.current, CHART_COLORS.negative]);
    expect(screen.getByText("マイナスの値")).toBeInTheDocument();
  });

  it("マイナスが無ければ、負の色の凡例は出さない(比較が無い時は凡例も出さない)", () => {
    const { container } = render(<BarChart data={[{ label: "a", value: 10 }]} valueLabel="純売上" ariaLabel="x" />);
    expect(container.querySelector("ul")).toBeNull();
    expect(screen.queryByText("マイナスの値")).toBeNull();
  });
});
