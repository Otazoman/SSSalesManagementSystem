import { addMonthsToDate, formatJstDate } from "shared/date/jst-date";

export interface SalesPeriod {
  from: string;
  to: string;
}

export type SalesPresetKey = "thisFiscalYear" | "previousFiscalYear" | "thisMonth" | "previousMonth";

export const SALES_PRESET_LABELS: Record<SalesPresetKey, string> = {
  thisFiscalYear: "今年度",
  previousFiscalYear: "前年度",
  thisMonth: "今月",
  previousMonth: "前月",
};

/** 会社設定の年度の開始月(1〜12)。不正な値は既定の 4 月にする */
export function parseFiscalYearStartMonth(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 4;
}

/** 日付(YYYY-MM-DD)の n 日後(負の値で前日)。日本時間の暦の上で計算する */
function addDaysToDate(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** 年度の期間(開始月の 1 日 〜 翌年の開始月の前日)。offsetYears = -1 で前年度 */
export function fiscalYearPeriod(today: string, startMonth: number, offsetYears = 0): SalesPeriod {
  const [y, m] = today.split("-").map(Number);
  const startYear = (m >= startMonth ? y : y - 1) + offsetYears;
  const from = `${startYear}-${String(startMonth).padStart(2, "0")}-01`;
  return { from, to: addDaysToDate(addMonthsToDate(from, 12), -1) };
}

/** 月の期間(その月の 1 日 〜 末日)。offsetMonths = -1 で前月 */
export function monthPeriod(today: string, offsetMonths = 0): SalesPeriod {
  const [y, m] = today.split("-").map(Number);
  const from = addMonthsToDate(`${y}-${String(m).padStart(2, "0")}-01`, offsetMonths);
  return { from, to: addDaysToDate(addMonthsToDate(from, 1), -1) };
}

/** 4 種類のプリセットの期間。今日は日本時間の今日 */
export function presetPeriod(key: SalesPresetKey, startMonth: number, today: Date = new Date()): SalesPeriod {
  const todayYmd = formatJstDate(today);
  switch (key) {
    case "thisFiscalYear":
      return fiscalYearPeriod(todayYmd, startMonth, 0);
    case "previousFiscalYear":
      return fiscalYearPeriod(todayYmd, startMonth, -1);
    case "thisMonth":
      return monthPeriod(todayYmd, 0);
    case "previousMonth":
      return monthPeriod(todayYmd, -1);
  }
}
