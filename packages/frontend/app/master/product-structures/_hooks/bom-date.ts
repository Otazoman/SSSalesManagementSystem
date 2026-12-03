import { formatJstDate } from "shared/date/jst-date";
import { PeriodStatus } from "../_types";

export const formatToInputDate = (
  dateVal: string | number | null | undefined,
): string => {
  if (!dateVal) return "";
  try {
    // YYYY-MM-DD(UTC の 0時)はそのまま。時刻付きの値(登録時の現在時刻など)は日本時間の日付にする
    if (typeof dateVal === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
      return dateVal;
    }
    const parsed = new Date(
      typeof dateVal === "string" && !isNaN(Number(dateVal))
        ? Number(dateVal)
        : dateVal,
    );
    if (isNaN(parsed.getTime())) return "";
    return formatJstDate(parsed);
  } catch (e) {
    console.error("日付パースエラー:", dateVal, e);
    return "";
  }
};

export const getPeriodStatus = (
  from: string | number,
  to: string | number | null,
): PeriodStatus => {
  const nowTime = Date.now();
  const fromTime = new Date(from).getTime();
  const toTime = to ? new Date(to).getTime() : null;
  if (nowTime < fromTime)
    return {
      code: "future",
      label: "🟡 将来適用",
      className: "bg-amber-50 text-amber-700 border-amber-200",
    };
  if (toTime && nowTime > toTime)
    return {
      code: "expired",
      label: "🔴 期限切れ",
      className: "bg-rose-50 text-red-700 border-rose-200",
    };
  return {
    code: "current",
    label: "🟢 現行有効",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
  };
};
