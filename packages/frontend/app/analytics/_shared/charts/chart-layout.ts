// グラフの描画領域(viewBox の座標)。BarChart と ParetoChart で共通にする。
export const CHART_WIDTH = 520;
export const CHART_HEIGHT = 300;

export interface PlotArea {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** 目盛りの文字と、下の分類名(斜め)の場所を空けた描画領域 */
export function plotArea(rightMargin = 12): PlotArea {
  return { left: 84, right: CHART_WIDTH - rightMargin, top: 16, bottom: CHART_HEIGHT - 72 };
}
