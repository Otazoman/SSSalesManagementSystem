import { formatJstDate } from "shared/date/jst-date";

// 表の表示用(数字は桁区切り、日付は日本時間。空欄は「-」)
export const EMPTY_TEXT = "-";

export function formatQuantity(value: number): string {
  return value.toLocaleString("ja-JP", { maximumFractionDigits: 3 });
}

export function formatYen(value: number): string {
  return value.toLocaleString("ja-JP");
}

/** 評価単価(小数第2位まで) */
export function formatUnitCost(value: number): string {
  return value.toLocaleString("ja-JP", { maximumFractionDigits: 2 });
}

export function formatPercent(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

/** ISO 日時を日本時間の日付(YYYY-MM-DD)にする。無ければ「-」 */
export function formatJstDateText(iso: string | null): string {
  if (!iso) return EMPTY_TEXT;
  return formatJstDate(new Date(iso));
}

/** CSV 用の値(空欄は空文字) */
export function csvDateText(iso: string | null): string {
  return iso ? formatJstDate(new Date(iso)) : "";
}
