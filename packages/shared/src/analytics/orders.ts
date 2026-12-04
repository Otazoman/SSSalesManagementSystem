// 受注の分析(GET /api/analytics/orders)の条件・応答の定義。
// 金額は税抜・円(整数)。受注日(日本時間)の期間で、承認済み(APPROVED)の受注の明細を集計する。
import * as v from "valibot";
import { analyticsCompareSchema, analyticsYmdSchema } from "./query-common";

export const ORDERS_GROUP_BY_VALUES = ["month", "partner", "item", "person", "department", "itemCategory"] as const;
export type OrdersGroupBy = (typeof ORDERS_GROUP_BY_VALUES)[number];

export const ORDERS_GROUP_BY_LABELS: Record<OrdersGroupBy, string> = {
  month: "月別",
  partner: "取引先別",
  item: "品目別",
  person: "担当者別",
  department: "部門別",
  itemCategory: "品目の分類",
};

export const ordersAnalyticsQuerySchema = v.pipe(
  v.object({
    from: analyticsYmdSchema,
    to: analyticsYmdSchema,
    groupBy: v.optional(
      v.picklist(ORDERS_GROUP_BY_VALUES, "groupBy は month・partner・item・person・department・itemCategory のいずれかです"),
      "month",
    ),
    partnerId: v.optional(v.pipe(v.string(), v.minLength(1))),
    itemId: v.optional(v.pipe(v.string(), v.minLength(1))),
    compare: analyticsCompareSchema,
  }),
  v.check((q) => q.from <= q.to, "開始日は終了日以前にしてください"),
);

export type OrdersAnalyticsQuery = v.InferOutput<typeof ordersAnalyticsQuerySchema>;

// 金額・件数の列(行と合計で共通)
const amountFields = {
  /** 受注の明細の金額の合計(税抜。数量 × 単価) */
  amount: v.number(),
  /** 受注の明細の数量の合計 */
  quantity: v.number(),
  /** 受注の件数(受注伝票の数。行は、その単位の明細を含む受注の数。合計は受注伝票の全体の数で、行の件数の和とは一致しない場合がある) */
  count: v.number(),
  /** 前年の同じ期間の金額(比較しない時は null) */
  previousAmount: v.nullable(v.number()),
  /** 金額の増減率((今年 − 前年) ÷ |前年|)。前年が 0 または比較しない時は null */
  changeRate: v.nullable(v.number()),
};

export const ordersAnalyticsRowSchema = v.object({
  /** 集計のキー(月は YYYY-MM、取引先・品目・担当者・部門はそれぞれの id。キーの無い行は null) */
  key: v.nullable(v.string()),
  name: v.string(),
  ...amountFields,
});

export const ordersAnalyticsResponseSchema = v.object({
  groupBy: v.picklist(ORDERS_GROUP_BY_VALUES),
  from: v.string(),
  to: v.string(),
  compare: v.boolean(),
  previousFrom: v.nullable(v.string()),
  previousTo: v.nullable(v.string()),
  rows: v.array(ordersAnalyticsRowSchema),
  totals: v.object(amountFields),
});

export type OrdersAnalyticsRow = v.InferOutput<typeof ordersAnalyticsRowSchema>;
export type OrdersAnalyticsResponse = v.InferOutput<typeof ordersAnalyticsResponseSchema>;
