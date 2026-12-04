// 分析の条件(期間・比較)の共通部品。受注・発注・仕入の分析の条件で使う(売上の分析は sales.ts に同じ内容を持つ)。
import * as v from "valibot";

/** YYYY-MM-DD の形で、実在する日付だけを通す */
function isRealYmd(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** 期間の日付(YYYY-MM-DD・日本時間の日付) */
export const analyticsYmdSchema = v.pipe(
  v.string("日付を指定してください"),
  v.check(isRealYmd, "日付は YYYY-MM-DD の形で、実在する日付を指定してください"),
);

/** 前年の同じ期間と比べるかどうか(省略時は比べない) */
export const analyticsCompareSchema = v.optional(v.picklist(["true", "false"], "compare は true か false です"), "false");
