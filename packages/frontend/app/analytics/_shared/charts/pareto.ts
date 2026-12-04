// パレート(ABC分析の下準備)の並べ替えと累計の計算。描画には依存しない。

export interface ChartItem {
  label: string;
  value: number;
}

export interface ParetoPoint extends ChartItem {
  /** この行までの累計の比率(0〜1)。合計が 0 以下の時は 0 */
  cumulativeRatio: number;
}

/** 値の大きい順に並べ、各行までの累計の比率を付ける。同じ値は入力の順を保つ */
export function paretoPoints(items: ChartItem[]): ParetoPoint[] {
  const sorted = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.value - a.item.value || a.index - b.index)
    .map(({ item }) => item);
  const total = sorted.reduce((sum, item) => sum + item.value, 0);
  let running = 0;
  return sorted.map((item) => {
    running += item.value;
    return { ...item, cumulativeRatio: total > 0 ? running / total : 0 };
  });
}
