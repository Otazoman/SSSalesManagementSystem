// 仕入の分析(GET /api/analytics/purchases)の条件・応答の定義。
// 金額は税抜・円(整数)。仕入日(日本時間)の期間で、承認済み(APPROVED)の仕入の明細を集計する。
// 返品・値引・訂正は純額に含める(売上の分析と同じ符号の決め方)。原価・粗利は持たない。
import * as v from "valibot";
import { analyticsCompareSchema, analyticsYmdSchema } from "./query-common";

export const PURCHASES_GROUP_BY_VALUES = ["month", "partner", "item", "person", "department", "itemCategory"] as const;
export type PurchasesGroupBy = (typeof PURCHASES_GROUP_BY_VALUES)[number];

export const PURCHASES_GROUP_BY_LABELS: Record<PurchasesGroupBy, string> = {
  month: "月別",
  partner: "取引先別",
  item: "品目別",
  person: "担当者別",
  department: "部門別",
  itemCategory: "品目の分類",
};

export const purchasesAnalyticsQuerySchema = v.pipe(
  v.object({
    from: analyticsYmdSchema,
    to: analyticsYmdSchema,
    groupBy: v.optional(
      v.picklist(PURCHASES_GROUP_BY_VALUES, "groupBy は month・partner・item・person・department・itemCategory のいずれかです"),
      "month",
    ),
    partnerId: v.optional(v.pipe(v.string(), v.minLength(1))),
    itemId: v.optional(v.pipe(v.string(), v.minLength(1))),
    compare: analyticsCompareSchema,
  }),
  v.check((q) => q.from <= q.to, "開始日は終了日以前にしてください"),
);

export type PurchasesAnalyticsQuery = v.InferOutput<typeof purchasesAnalyticsQuerySchema>;

// 金額・数量・件数の列(行と合計で共通)
const amountFields = {
  /** 仕入(PURCHASE)の金額の合計 */
  purchase: v.number(),
  /** 返品(RETURN)の金額の合計(負の値) */
  returns: v.number(),
  /** 値引(DISCOUNT)の金額の合計(負の値) */
  discounts: v.number(),
  /** 訂正(CORRECTION・赤伝)の金額の合計(負の値) */
  corrections: v.number(),
  /** 純仕入 = 仕入 + 返品 + 値引 + 訂正 */
  netAmount: v.number(),
  /** 純数量(仕入は +、返品・値引・訂正は −) */
  netQuantity: v.number(),
  /** 伝票の件数(仕入・返品・値引・訂正のすべての種類。行は、その単位の明細を含む伝票の数。合計は伝票の全体の数で、行の件数の和とは一致しない場合がある) */
  count: v.number(),
  /** 前年の同じ期間の純仕入(比較しない時は null) */
  previousNetAmount: v.nullable(v.number()),
  /** 純仕入の増減率((今年 − 前年) ÷ |前年|)。前年が 0 または比較しない時は null */
  changeRate: v.nullable(v.number()),
};

export const purchasesAnalyticsRowSchema = v.object({
  /** 集計のキー(月は YYYY-MM、取引先・品目・担当者・部門はそれぞれの id。キーの無い行は null) */
  key: v.nullable(v.string()),
  name: v.string(),
  ...amountFields,
});

export const purchasesAnalyticsResponseSchema = v.object({
  groupBy: v.picklist(PURCHASES_GROUP_BY_VALUES),
  from: v.string(),
  to: v.string(),
  compare: v.boolean(),
  previousFrom: v.nullable(v.string()),
  previousTo: v.nullable(v.string()),
  rows: v.array(purchasesAnalyticsRowSchema),
  totals: v.object(amountFields),
});

export type PurchasesAnalyticsRow = v.InferOutput<typeof purchasesAnalyticsRowSchema>;
export type PurchasesAnalyticsResponse = v.InferOutput<typeof purchasesAnalyticsResponseSchema>;
