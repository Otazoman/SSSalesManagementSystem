// 入荷・出荷の分析の共通の定義(条件・応答)。入荷(receipts)と出荷(shipments)で同じ形を使う。
// 数量は確定(APPROVED)した入荷・出荷の明細の数量。金額は持たない(入荷・出荷の伝票には単価が無いため)。
// 品目ごとに単位が違うため、月・取引先などの行の数量は、違う単位の数量を足した値になる。
import * as v from "valibot";
import { analyticsCompareSchema, analyticsYmdSchema } from "./query-common";

export type MovementDirection = "receipt" | "shipment";

export const MOVEMENT_GROUP_BY_VALUES = [
  "month",
  "partner",
  "item",
  "itemCategory",
  "warehouse",
  "movementType",
  "orderPerson",
  "orderPersonDepartment",
  "registeredBy",
  "registeredByDepartment",
] as const;
export type MovementGroupBy = (typeof MOVEMENT_GROUP_BY_VALUES)[number];

/** 区分(取引先との入出荷・倉庫の間の移動・取引先なし)の絞り込み。省略時は all */
export const MOVEMENT_TYPE_VALUES = ["all", "partner", "transfer", "noPartner"] as const;
export type MovementType = (typeof MOVEMENT_TYPE_VALUES)[number];

/** 区分の値(集計の単位 movementType の行のキーにも使う) */
export const MOVEMENT_TYPE_LABELS: Record<Exclude<MovementType, "all">, string> = {
  partner: "取引先との入出荷",
  transfer: "倉庫の間の移動",
  noPartner: "取引先なし",
};

export const MOVEMENT_TYPE_FILTER_LABELS: Record<MovementType, string> = {
  all: "すべて",
  partner: "取引先との入出荷",
  transfer: "倉庫の間の移動",
  noPartner: "取引先なし",
};

/** 集計の単位の名前。担当者は方向で変える(入荷は発注の担当者、出荷は受注の担当者) */
export function movementGroupByLabels(direction: MovementDirection): Record<MovementGroupBy, string> {
  const isReceipt = direction === "receipt";
  return {
    month: "月別",
    partner: "取引先別",
    item: "品目別",
    itemCategory: "品目の分類",
    warehouse: "倉庫別",
    movementType: "区分別",
    orderPerson: isReceipt ? "発注の担当者別" : "受注の担当者別",
    orderPersonDepartment: isReceipt ? "発注の担当者の部門別" : "受注の担当者の部門別",
    registeredBy: "登録した人別",
    registeredByDepartment: "登録した人の部門別",
  };
}

export const movementAnalyticsQuerySchema = v.pipe(
  v.object({
    from: analyticsYmdSchema,
    to: analyticsYmdSchema,
    groupBy: v.optional(
      v.picklist(
        MOVEMENT_GROUP_BY_VALUES,
        "groupBy は month・partner・item・itemCategory・warehouse・movementType・orderPerson・orderPersonDepartment・registeredBy・registeredByDepartment のいずれかです",
      ),
      "month",
    ),
    partnerId: v.optional(v.pipe(v.string(), v.minLength(1))),
    itemId: v.optional(v.pipe(v.string(), v.minLength(1))),
    warehouseId: v.optional(v.pipe(v.string(), v.minLength(1))),
    movementType: v.optional(
      v.picklist(MOVEMENT_TYPE_VALUES, "movementType は all・partner・transfer・noPartner のいずれかです"),
      "all",
    ),
    compare: analyticsCompareSchema,
  }),
  v.check((q) => q.from <= q.to, "開始日は終了日以前にしてください"),
);

export type MovementAnalyticsQuery = v.InferOutput<typeof movementAnalyticsQuerySchema>;

const quantityFields = {
  /** 確定した明細の数量の合計(品目ごとに単位が違うため、違う単位の数量を足した値になりうる) */
  quantity: v.number(),
  /** 伝票の数(行は、その単位の明細を含む伝票の数。合計は伝票の全体の数で、行の件数の和とは一致しない場合がある) */
  count: v.number(),
  /** 前年の同じ期間の数量(比較しない時は null) */
  previousQuantity: v.nullable(v.number()),
  /** 数量の増減率((今年 − 前年) ÷ |前年|)。前年が 0 または比較しない時は null */
  changeRate: v.nullable(v.number()),
};

export const movementAnalyticsRowSchema = v.object({
  /** 集計のキー(月は YYYY-MM、取引先・品目・倉庫・担当者などは id、区分は partner・transfer・noPartner。キーの無い行は null) */
  key: v.nullable(v.string()),
  name: v.string(),
  ...quantityFields,
});

export const movementAnalyticsResponseSchema = v.object({
  groupBy: v.picklist(MOVEMENT_GROUP_BY_VALUES),
  from: v.string(),
  to: v.string(),
  compare: v.boolean(),
  previousFrom: v.nullable(v.string()),
  previousTo: v.nullable(v.string()),
  rows: v.array(movementAnalyticsRowSchema),
  totals: v.object(quantityFields),
});

export type MovementAnalyticsRow = v.InferOutput<typeof movementAnalyticsRowSchema>;
export type MovementAnalyticsResponse = v.InferOutput<typeof movementAnalyticsResponseSchema>;
