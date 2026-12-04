import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { BarChart } from "./BarChart";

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
});
