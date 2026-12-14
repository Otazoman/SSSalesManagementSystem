// グラフの色(SVG の fill / stroke に直接書く値)。色はここだけで決める。
// 文字は画面の文字色のルール(text-slate-700 以上)に合わせ、slate-700 を使う。

/** 棒の2つの系列(今年・比較)の色の組。画面ごとに変える */
export interface ChartTheme {
  /** 今年・現在の系列の棒 */
  current: string;
  /** 前年などの比較の系列の棒(current より淡い色) */
  previous: string;
}

/** 画面ごとの棒の色。既定(default)は青。受注は青、発注は紫、売上は緑、仕入は橙、入荷は青緑、出荷は赤系、見積は水色、購買申請は桃色 */
export const CHART_THEMES = {
  default: { current: "#2563eb", previous: "#93c5fd" },
  orders: { current: "#2563eb", previous: "#93c5fd" },
  purchaseOrders: { current: "#7c3aed", previous: "#c4b5fd" },
  sales: { current: "#059669", previous: "#6ee7b7" },
  purchases: { current: "#ea580c", previous: "#fdba74" },
  receipts: { current: "#0d9488", previous: "#5eead4" },
  shipments: { current: "#e11d48", previous: "#fda4af" },
  quotes: { current: "#0284c7", previous: "#7dd3fc" },
  purchaseRequests: { current: "#c026d3", previous: "#f0abfc" },
} as const satisfies Record<string, ChartTheme>;

export const CHART_COLORS = {
  /** 文字(目盛り・ラベル) */
  text: "#334155",
  /** 今年・現在の系列の棒の既定の色(パレート図の棒。slate-700) */
  current: "#334155",
  /** 前年などの比較の系列の棒の既定の色(slate-400) */
  previous: "#94a3b8",
  /** 負の値の棒(赤)。系列によらず、マイナスの棒はこの色にする */
  negative: "#dc2626",
  /** 累積の折れ線(orange-600) */
  line: "#ea580c",
  /** 目盛りの補助線(slate-200) */
  grid: "#e2e8f0",
  /** 基準線(slate-500) */
  reference: "#64748b",
} as const;

/** 品目の分類(ABC 分析)の色。A が最も大きい */
export const ABC_CLASS_COLORS = {
  A: "#2563eb",
  B: "#38bdf8",
  C: "#94a3b8",
} as const;
