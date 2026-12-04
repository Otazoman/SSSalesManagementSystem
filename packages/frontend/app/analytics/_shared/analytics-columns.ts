// 分析の表の列の定義(表示と CSV で共通)。金額・件数・比率の書式をここでそろえる。

export type AnalyticsColumnKind = "text" | "number" | "percent" | "signedPercent";

export interface AnalyticsColumn<A> {
  label: string;
  kind: AnalyticsColumnKind;
  /** 値。比率は 0〜1、金額・件数は数値。無い時は null */
  value: (amounts: A) => number | string | null;
}

/** 表の 1 セルの表示(null は「-」、比率は % の 1 桁) */
export function formatCell<A>(column: AnalyticsColumn<A>, value: number | string | null): string {
  if (value === null) return "-";
  if (column.kind === "text") return String(value);
  if (column.kind === "number") return Number(value).toLocaleString("ja-JP");
  const n = Number(value);
  const text = `${(n * 100).toFixed(1)}%`;
  return column.kind === "signedPercent" && n > 0 ? `+${text}` : text;
}

/** CSV の 1 セルの値(数値はそのまま、比率は % の数字の 1 桁、無い時は空) */
export function csvCellValue<A>(column: AnalyticsColumn<A>, value: number | string | null): string | number | null {
  if (value === null) return null;
  if (column.kind === "text" || column.kind === "number") return value;
  return (Number(value) * 100).toFixed(1);
}
