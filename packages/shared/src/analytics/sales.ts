// 売上・粗利の分析(GET /api/analytics/sales)の条件・応答の定義。
// 金額は税抜・円(整数)。原価は仕入の期間平均単価から計算し、粗利率は「原価が分かる売上」に対する比率(0〜1)。
import * as v from "valibot";

export const SALES_GROUP_BY_VALUES = ["month", "partner", "item", "salesPerson", "department", "itemCategory"] as const;
export type SalesGroupBy = (typeof SALES_GROUP_BY_VALUES)[number];

export const SALES_GROUP_BY_LABELS: Record<SalesGroupBy, string> = {
  month: "月別",
  partner: "取引先別",
  item: "品目別",
  salesPerson: "担当者別",
  department: "部門別",
  itemCategory: "品目の分類",
};

/** YYYY-MM-DD の形で、実在する日付だけを通す */
function isRealYmd(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

const ymdSchema = v.pipe(
  v.string("日付を指定してください"),
  v.check(isRealYmd, "日付は YYYY-MM-DD の形で、実在する日付を指定してください"),
);

export const salesAnalyticsQuerySchema = v.pipe(
  v.object({
    from: ymdSchema,
    to: ymdSchema,
    groupBy: v.optional(v.picklist(SALES_GROUP_BY_VALUES, "groupBy は month・partner・item・salesPerson・department・itemCategory のいずれかです"), "month"),
    partnerId: v.optional(v.pipe(v.string(), v.minLength(1))),
    itemId: v.optional(v.pipe(v.string(), v.minLength(1))),
    compare: v.optional(v.picklist(["true", "false"], "compare は true か false です"), "false"),
  }),
  v.check((q) => q.from <= q.to, "開始日は終了日以前にしてください"),
);

export type SalesAnalyticsQuery = v.InferOutput<typeof salesAnalyticsQuerySchema>;

// 金額の列(行と合計で共通)
const amountFields = {
  /** 売上(SALE)の合計 */
  sales: v.number(),
  /** 返品(RETURN)の合計(負の値) */
  returns: v.number(),
  /** 値引(DISCOUNT)の合計(負の値) */
  discounts: v.number(),
  /** 訂正(CORRECTION・赤伝)の合計(負の値) */
  corrections: v.number(),
  /** 純売上 = 売上 + 返品 + 値引 + 訂正 */
  netSales: v.number(),
  /** 伝票の件数(売上・返品・値引・訂正のすべての種類。行は、その単位の明細を含む伝票の数。合計は伝票の全体の数で、行の件数の和とは一致しない場合がある) */
  count: v.number(),
  /** 原価(仕入の期間平均単価 × 符号付き数量。原価が分かる売上だけ) */
  cost: v.number(),
  /** 粗利 = 原価が分かる純売上 − 原価 */
  grossProfit: v.number(),
  /** 粗利率(粗利 ÷ 原価が分かる純売上)。分母が 0 の時は null */
  grossMargin: v.nullable(v.number()),
  /** 原価不明の純売上(品目が無い明細、または同じ期間に仕入が無い品目) */
  costUnknownSales: v.number(),
  /** 原価不明の明細の件数 */
  costUnknownCount: v.number(),
  /** 前年の同じ期間の純売上(比較しない時は null) */
  previousNetSales: v.nullable(v.number()),
  /** 純売上の増減率((今年 − 前年) ÷ |前年|)。前年が 0 または比較しない時は null */
  changeRate: v.nullable(v.number()),
};

export const salesAnalyticsRowSchema = v.object({
  /** 集計のキー(月は YYYY-MM、取引先・品目・担当者・部門はそれぞれの id。キーの無い行は null) */
  key: v.nullable(v.string()),
  name: v.string(),
  ...amountFields,
});

export const salesAnalyticsResponseSchema = v.object({
  groupBy: v.picklist(SALES_GROUP_BY_VALUES),
  from: v.string(),
  to: v.string(),
  compare: v.boolean(),
  previousFrom: v.nullable(v.string()),
  previousTo: v.nullable(v.string()),
  rows: v.array(salesAnalyticsRowSchema),
  totals: v.object(amountFields),
});

export type SalesAnalyticsRow = v.InferOutput<typeof salesAnalyticsRowSchema>;
export type SalesAnalyticsResponse = v.InferOutput<typeof salesAnalyticsResponseSchema>;
