// グラフの色(SVG の fill / stroke に直接書く値)。色はここだけで決める。
// 文字は画面の文字色のルール(text-slate-700 以上)に合わせ、slate-700 を使う。
export const CHART_COLORS = {
  /** 文字(目盛り・ラベル) */
  text: "#334155",
  /** 今年・現在の系列の棒(slate-700) */
  current: "#334155",
  /** 前年などの比較の系列の棒(slate-400) */
  previous: "#94a3b8",
  /** 累積の折れ線(amber-700) */
  line: "#b45309",
  /** 目盛りの補助線(slate-200) */
  grid: "#e2e8f0",
  /** 基準線(slate-500) */
  reference: "#64748b",
} as const;
