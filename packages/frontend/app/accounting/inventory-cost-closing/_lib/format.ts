// 在庫の月次の締めの表示の整形(日本時間・桁区切り)

const JST_DATE_TIME = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** 日時(ISO 文字列)を日本時間の「2026/10/31 23:59」の形にする */
export function formatJstDateTime(iso: string): string {
  return JST_DATE_TIME.format(new Date(iso));
}

/** 締めた月(YYYY-MM)を「2026年10月」の形にする */
export function formatMonthLabel(month: string | null): string {
  if (!month) return "";
  const [year, mo] = month.split("-");
  return `${year}年${Number(mo)}月`;
}

/** 数量(小数は最大3桁)。金額・件数は整数の桁区切り */
export function formatQuantity(value: number): string {
  return value.toLocaleString("ja-JP", { maximumFractionDigits: 3 });
}

export function formatYen(value: number): string {
  return value.toLocaleString("ja-JP");
}

/** 評価単価(小数第2位まで)。単価が決まらない時は「単価不明」 */
export function formatUnitCost(value: number | null): string {
  if (value === null) return "単価不明";
  return value.toLocaleString("ja-JP", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}
