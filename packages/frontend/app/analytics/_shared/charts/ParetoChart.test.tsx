import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ParetoChart } from "./ParetoChart";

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
});
