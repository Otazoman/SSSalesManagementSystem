import * as v from "valibot";

// 受注残・在庫の分析の入力(クエリ文字列)。空文字の項目は省略と同じに扱う(repository 側で判定する)
const optionalText = v.optional(v.string());
const optionalDate = v.optional(v.pipe(v.string(), v.isoDate("日付の形式が不正です(YYYY-MM-DD)")));

// 受注残(承認済み受注の明細のうち、まだ出荷していないもの)
export const analyticsBacklogQuerySchema = v.object({
  partnerId: optionalText,
  itemId: optionalText,
  orderDateFrom: optionalDate,
  orderDateTo: optionalDate,
});

// 在庫の分析(品目ごとの在庫・動きの停滞・在庫金額)。評価の方法の既定は最終仕入原価法
// 総平均法の期間(from・to)は総平均法の時だけ使う(空の時は画面が今年度の期間を入れる)
export const analyticsStockQuerySchema = v.object({
  warehouseId: optionalText,
  valuation: v.optional(v.picklist(["lastPurchase", "totalAverage", "monthlyAverage"], "評価の方法が不正です")),
  from: optionalDate,
  to: optionalDate,
  staleDays: v.optional(
    v.pipe(
      v.string(),
      v.transform(Number),
      v.integer("日数は整数で指定してください"),
      v.minValue(0, "日数は0以上で指定してください"),
      v.maxValue(3650, "日数は3650以下で指定してください"),
    ),
  ),
});

// ABC分析(期間の純売上を品目ごとに並べる)
export const analyticsAbcQuerySchema = v.object({
  from: v.pipe(v.string(), v.isoDate("開始日の形式が不正です(YYYY-MM-DD)")),
  to: v.pipe(v.string(), v.isoDate("終了日の形式が不正です(YYYY-MM-DD)")),
});

export type AnalyticsBacklogQuery = v.InferOutput<typeof analyticsBacklogQuerySchema>;
export type AnalyticsStockQuery = v.InferOutput<typeof analyticsStockQuerySchema>;
export type AnalyticsAbcQuery = v.InferOutput<typeof analyticsAbcQuerySchema>;
