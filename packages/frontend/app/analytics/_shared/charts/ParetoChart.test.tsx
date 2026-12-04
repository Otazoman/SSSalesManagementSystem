import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ParetoChart } from "./ParetoChart";
import { ABC_CLASS_COLORS, CHART_COLORS } from "./chart-palette";

const ITEMS = [
  { label: "C品", value: 100 },
  { label: "A品", value: 600 },
  { label: "B品", value: 300 },
];

describe("ParetoChart", () => {
  it("値の大きい順の棒を描き、各行の説明(名前・金額)を付ける", () => {
    const { container } = render(<ParetoChart items={ITEMS} valueLabel="売上" ariaLabel="品目別のパレート図" />);
    expect(screen.getByRole("img", { name: "品目別のパレート図" })).toBeInTheDocument();
    const titles = Array.from(container.querySelectorAll("rect > title")).map((t) => t.textContent);
    expect(titles).toEqual(["A品 売上: 600円", "B品 売上: 300円", "C品 売上: 100円"]);
  });

  it("累計の折れ線と、行ごとの累計の点(%)を描く", () => {
    const { container } = render(<ParetoChart items={ITEMS} valueLabel="売上" ariaLabel="パレート" />);
    expect(container.querySelector("polyline")).not.toBeNull();
    const dots = Array.from(container.querySelectorAll("circle > title")).map((t) => t.textContent);
    expect(dots).toEqual(["A品 累計: 60.0%", "B品 累計: 90.0%", "C品 累計: 100.0%"]);
  });

  it("既定で 70% と 90% の基準線を引き、右の軸を 0〜100% で出す", () => {
    const { container } = render(<ParetoChart items={ITEMS} valueLabel="売上" ariaLabel="パレート" />);
    expect(container.querySelectorAll("line[stroke-dasharray]")).toHaveLength(2);
    expect(screen.getByText("基準線: 70%・90%")).toBeInTheDocument();
    const texts = Array.from(container.querySelectorAll("svg text")).map((t) => t.textContent);
    expect(texts).toContain("0%");
    expect(texts).toContain("100%");
  });

  it("基準線を空にすると、基準線も凡例も出さない", () => {
    const { container } = render(
      <ParetoChart items={ITEMS} valueLabel="売上" ariaLabel="パレート" referenceLines={[]} />,
    );
    expect(container.querySelectorAll("line[stroke-dasharray]")).toHaveLength(0);
    expect(screen.queryByText(/基準線/)).toBeNull();
  });

  it("行が無ければ何も描かない", () => {
    const { container } = render(<ParetoChart items={[]} valueLabel="売上" ariaLabel="空" />);
    expect(container.querySelector("svg")).toBeNull();
  });

  it("累計の折れ線の既定の色は橙(#ea580c)", () => {
    const { container } = render(<ParetoChart items={ITEMS} valueLabel="売上" ariaLabel="パレート" />);
    expect(container.querySelector("polyline")?.getAttribute("stroke")).toBe("#ea580c");
    expect(CHART_COLORS.line).toBe("#ea580c");
  });

  it("棒の色は既定では全部同じ色。barColor を渡すと、並べ替えた後の順番と行ごとに色を変える", () => {
    const classed = [
      { label: "C品", value: 100, cls: "C" },
      { label: "A品", value: 600, cls: "A" },
      { label: "B品", value: 300, cls: "B" },
    ];
    const { container } = render(
      <ParetoChart
        items={classed}
        valueLabel="売上"
        ariaLabel="ABC"
        barColor={(_index, item) => ABC_CLASS_COLORS[item.cls as "A" | "B" | "C"]}
      />,
    );
    const fills = Array.from(container.querySelectorAll("svg rect")).map((r) => r.getAttribute("fill"));
    // 値の大きい順: A品(A)・B品(B)・C品(C)
    expect(fills).toEqual([ABC_CLASS_COLORS.A, ABC_CLASS_COLORS.B, ABC_CLASS_COLORS.C]);
  });

  it("barColor の index は並べ替えた後の順番(0 始まり)", () => {
    const seen: number[] = [];
    render(
      <ParetoChart
        items={ITEMS}
        valueLabel="売上"
        ariaLabel="x"
        barColor={(index) => {
          seen.push(index);
          return "#000000";
        }}
      />,
    );
    expect(seen).toEqual([0, 1, 2]);
  });

  it("barLegend を渡すと、凡例はその色の説明に置き換わる(値の名前の凡例は出さない)", () => {
    const { container } = render(
      <ParetoChart
        items={ITEMS}
        valueLabel="売上"
        ariaLabel="x"
        barLegend={[
          { label: "A(上位)", color: ABC_CLASS_COLORS.A },
          { label: "B", color: ABC_CLASS_COLORS.B },
        ]}
      />,
    );
    expect(screen.getByText("A(上位)")).toBeInTheDocument();
    expect(screen.getByText("B")).toBeInTheDocument();
    expect(screen.queryByText("売上")).toBeNull();
    const swatches = Array.from(container.querySelectorAll("ul span.rounded-sm")).map(
      (el) => (el as HTMLElement).style.backgroundColor,
    );
    expect(swatches).toEqual(["rgb(37, 99, 235)", "rgb(56, 189, 248)"]);
  });

  it("preserveOrder を付けると、渡された順のまま描き、累計の最後の点は 100%", () => {
    const { container } = render(
      <ParetoChart
        items={[
          { label: "A品", value: 600 },
          { label: "B品", value: 300 },
          { label: "その他", value: 1000 },
        ]}
        valueLabel="売上"
        ariaLabel="パレート"
        preserveOrder
      />,
    );
    const titles = Array.from(container.querySelectorAll("rect > title")).map((t) => t.textContent);
    expect(titles).toEqual(["A品 売上: 600円", "B品 売上: 300円", "その他 売上: 1,000円"]);
    const dots = Array.from(container.querySelectorAll("circle > title")).map((t) => t.textContent);
    expect(dots[dots.length - 1]).toBe("その他 累計: 100.0%");
  });
});
