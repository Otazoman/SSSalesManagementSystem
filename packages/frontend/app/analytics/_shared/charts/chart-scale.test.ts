import { describe, it, expect } from "vitest";
import { axisFor, formatAxisPercent, linearScale, niceStep, niceTicks, truncateLabel } from "./chart-scale";

describe("niceStep", () => {
  it("1・2・5 × 10^n の間隔を返す", () => {
    expect(niceStep(100, 5)).toBe(20);
    expect(niceStep(1000, 5)).toBe(200);
    expect(niceStep(1200000, 5)).toBe(500000);
    expect(niceStep(0.5, 5)).toBe(0.1);
  });

  it("範囲が 0 以下・不正な値は 1 を返す", () => {
    expect(niceStep(0, 5)).toBe(1);
    expect(niceStep(-3, 5)).toBe(1);
    expect(niceStep(Number.NaN, 5)).toBe(1);
  });
});

describe("niceTicks", () => {
  it("正の範囲は 0 から始まり、範囲を覆う", () => {
    expect(niceTicks(0, 1000)).toEqual([0, 200, 400, 600, 800, 1000]);
    expect(niceTicks(0, 1200)).toEqual([0, 500, 1000, 1500]);
  });

  it("負の値を含む範囲は 0 を必ず目盛りに含める", () => {
    const ticks = niceTicks(-300, 500);
    expect(ticks).toContain(0);
    expect(ticks[0]).toBeLessThanOrEqual(-300);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(500);
  });

  it("小数の間隔でも浮動小数の誤差を出さない", () => {
    expect(niceTicks(0, 0.5)).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5]);
  });

  it("範囲が潰れている時は最小値だけを返す", () => {
    expect(niceTicks(7, 7)).toEqual([7]);
  });
});

describe("axisFor", () => {
  it("値の並びから、0 を含む目盛りと、その目盛りを覆う範囲を決める", () => {
    const { domain, ticks } = axisFor([120, 340, -50]);
    expect(ticks[0]).toBeLessThanOrEqual(-50);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(340);
    expect(domain).toEqual({ min: ticks[0], max: ticks[ticks.length - 1] });
    expect(ticks).toContain(0);
  });

  it("全部 0 の時は 0 と 1 の範囲にする(棒が消えないように)", () => {
    expect(axisFor([0, 0])).toEqual({ domain: { min: 0, max: 1 }, ticks: [0, 1] });
    expect(axisFor([])).toEqual({ domain: { min: 0, max: 1 }, ticks: [0, 1] });
  });

  it("有限でない値は無視する", () => {
    expect(axisFor([Number.NaN, 100]).domain.max).toBeGreaterThanOrEqual(100);
  });
});

describe("linearScale", () => {
  it("範囲の両端を描画範囲の両端へ写す(y 軸は逆向き)", () => {
    const y = linearScale({ min: 0, max: 100 }, [200, 0]);
    expect(y(0)).toBe(200);
    expect(y(100)).toBe(0);
    expect(y(50)).toBe(100);
  });

  it("範囲が潰れている時は描画範囲の始点を返す", () => {
    expect(linearScale({ min: 5, max: 5 }, [10, 20])(5)).toBe(10);
  });
});

describe("表示の補助", () => {
  it("比率を整数の % にする", () => {
    expect(formatAxisPercent(0.7)).toBe("70%");
    expect(formatAxisPercent(1)).toBe("100%");
  });

  it("長い分類名は指定の文字数で切り、短い名前はそのまま", () => {
    expect(truncateLabel("得意先A", 8)).toBe("得意先A");
    expect(truncateLabel("株式会社サンプルトレーディング", 8)).toBe("株式会社サンプ…");
    expect(truncateLabel("abcdefghij", 4)).toBe("abc…");
  });
});
