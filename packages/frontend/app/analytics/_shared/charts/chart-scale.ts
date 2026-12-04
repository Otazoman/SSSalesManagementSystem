// グラフの目盛り・座標の計算(描画に依存しない純粋関数)。

export interface AxisDomain {
  min: number;
  max: number;
}

/** 範囲 span を target 個程度に分ける、1・2・5 × 10^n の間隔を返す */
export function niceStep(span: number, targetCount: number): number {
  if (!(span > 0) || !Number.isFinite(span) || targetCount < 1) return 1;
  const raw = span / targetCount;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / magnitude;
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return nice * magnitude;
}

/** [min, max] を覆う目盛り。範囲が 0 を含めば 0 も必ず目盛りになる */
export function niceTicks(min: number, max: number, targetCount = 5): number[] {
  if (!(max > min)) return [min];
  const step = niceStep(max - min, targetCount);
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const first = Math.floor(min / step);
  const last = Math.ceil(max / step);
  const ticks: number[] = [];
  for (let i = first; i <= last; i++) ticks.push(Number((i * step).toFixed(decimals)));
  return ticks;
}

/** 値の並びから軸の範囲と目盛りを決める。0 を必ず含め(棒の基準線を 0 にするため)、目盛りの外まで範囲を広げる */
export function axisFor(values: number[]): { domain: AxisDomain; ticks: number[] } {
  const finite = values.filter((v) => Number.isFinite(v));
  const min = finite.reduce((m, v) => Math.min(m, v), 0);
  const max = finite.reduce((m, v) => Math.max(m, v), 0);
  const ticks = min === max ? [0, 1] : niceTicks(min, max);
  return { domain: { min: ticks[0], max: ticks[ticks.length - 1] }, ticks };
}

/** 範囲 domain の値を、描画範囲 range(画面の座標)へ写す。range は [開始, 終了] */
export function linearScale(domain: AxisDomain, range: [number, number]): (value: number) => number {
  const [r0, r1] = range;
  const span = domain.max - domain.min;
  return (value) => (span === 0 ? r0 : r0 + ((value - domain.min) / span) * (r1 - r0));
}

/** 金額の表示(日本の桁区切り・円なしの数字) */
export function formatYen(value: number): string {
  return value.toLocaleString("ja-JP");
}

/** 比率(0〜1)を整数の % にする(目盛り用) */
export function formatAxisPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

/** 分類名を、目盛りの下に収まる長さで切る(全文は <title> で出す) */
export function truncateLabel(label: string, maxLength = 8): string {
  const chars = Array.from(label);
  return chars.length > maxLength ? `${chars.slice(0, maxLength - 1).join("")}…` : label;
}
