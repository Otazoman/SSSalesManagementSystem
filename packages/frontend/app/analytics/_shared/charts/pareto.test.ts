import { describe, it, expect } from "vitest";
import { paretoPoints } from "./pareto";

describe("paretoPoints", () => {
  it("値の大きい順に並べ、累計の比率を付ける", () => {
    const points = paretoPoints([
      { label: "C", value: 100 },
      { label: "A", value: 600 },
      { label: "B", value: 300 },
    ]);
    expect(points.map((p) => p.label)).toEqual(["A", "B", "C"]);
    expect(points.map((p) => p.cumulativeRatio)).toEqual([0.6, 0.9, 1]);
  });

  it("同じ値は入力の順を保つ", () => {
    const points = paretoPoints([
      { label: "first", value: 50 },
      { label: "second", value: 50 },
    ]);
    expect(points.map((p) => p.label)).toEqual(["first", "second"]);
  });

  it("合計が 0 の時は累計の比率を 0 にする", () => {
    const points = paretoPoints([
      { label: "a", value: 0 },
      { label: "b", value: 0 },
    ]);
    expect(points.map((p) => p.cumulativeRatio)).toEqual([0, 0]);
  });

  it("空の入力は空の配列を返す", () => {
    expect(paretoPoints([])).toEqual([]);
  });

  it("preserveOrder を付けると並べ替えず、渡された順で累計を計算する(最後の行の累計は 100%)", () => {
    const points = paretoPoints(
      [
        { label: "A", value: 600 },
        { label: "B", value: 300 },
        { label: "その他", value: 1000 },
      ],
      { preserveOrder: true },
    );
    expect(points.map((p) => p.label)).toEqual(["A", "B", "その他"]);
    expect(points.map((p) => p.cumulativeRatio)[2]).toBe(1);
    expect(points.map((p) => p.cumulativeRatio)).toEqual([600 / 1900, 900 / 1900, 1]);
  });

  it("preserveOrder を付けない既定の動作は変わらない(値の大きい順)", () => {
    const points = paretoPoints([
      { label: "A", value: 600 },
      { label: "その他", value: 1000 },
    ]);
    expect(points.map((p) => p.label)).toEqual(["その他", "A"]);
  });
});
