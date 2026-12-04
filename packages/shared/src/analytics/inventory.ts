import * as v from "valibot";

// 注残・在庫の分析(inventory)の応答の定義。backend の応答と frontend の型が同じ定義を使う
// 日時は JSON では ISO 文字列になる(Date → string)

/** 受注残の1行(承認済み受注の明細で、受注数量 − 出荷済み数量 > 0 のもの) */
export const analyticsBacklogRowSchema = v.object({
  salesOrderId: v.string(),
  orderDate: v.string(),
  partnerId: v.nullable(v.string()),
  partnerName: v.nullable(v.string()),
  salesOrderItemId: v.string(),
  itemId: v.string(),
  itemName: v.nullable(v.string()),
  quantity: v.number(),
  shippedQuantity: v.number(),
  remainingQuantity: v.number(),
  /** 引当数(受注明細の引当の記録の合計。引当の記録が無い明細は 0) */
  reservedQuantity: v.number(),
  deliveryDate: v.nullable(v.string()),
});

/** GET /backlog の応答(受注残の配列) */
export const analyticsBacklogResponseSchema = v.array(analyticsBacklogRowSchema);

/** 発注残の1行(承認済み発注の明細で、発注数量 − 入荷済数量 > 0 のもの) */
export const analyticsPurchaseBacklogRowSchema = v.object({
  purchaseOrderId: v.string(),
  orderDate: v.string(),
  partnerId: v.nullable(v.string()),
  partnerName: v.nullable(v.string()),
  orderItemId: v.string(),
  itemId: v.string(),
  itemName: v.nullable(v.string()),
  quantity: v.number(),
  /** 入荷済数量(承認済みの入荷実績の数量の合計。発注の画面の入荷の残数量と同じ数え方) */
  receivedQuantity: v.number(),
  remainingQuantity: v.number(),
  /** 納期(明細の回答納期。無ければ希望納期。どちらも無ければ null) */
  deliveryDate: v.nullable(v.string()),
  /** 納期超過(納期が日本時間の今日より前。納期が無い時は false) */
  overdue: v.boolean(),
});

/** GET /purchase-backlog の応答(発注残の配列) */
export const analyticsPurchaseBacklogResponseSchema = v.array(analyticsPurchaseBacklogRowSchema);

/** 在庫の分析の1行(品目ごと。金額は出さない) */
export const analyticsStockRowSchema = v.object({
  itemId: v.string(),
  itemName: v.nullable(v.string()),
  /** 在庫数量(品質区分が良品 NORMAL の合計) */
  stockQuantity: v.number(),
  /** 引当済み数量 */
  reservedQuantity: v.number(),
  /** 有効在庫(在庫数量 − 引当済み数量) */
  availableQuantity: v.number(),
  /** 最後に動いた日時(在庫の履歴が無い品目は null) */
  lastMovedAt: v.nullable(v.string()),
  /** 最後に動いた日(日本時間の今日までの日数。在庫の履歴が無い品目は null) */
  daysSinceLastMove: v.nullable(v.number()),
  /** 評価単価(円。単価が分からない品目は null。評価の方法は応答の valuation) */
  unitCost: v.nullable(v.number()),
  /** 在庫金額 = 在庫数量 × 評価単価(円の整数に四捨五入。単価が不明なら null) */
  stockValue: v.nullable(v.number()),
});

/** 在庫の評価の方法: 最終仕入原価法(今日までの最新の承認済み仕入の単価)・総平均法(期間の純仕入金額 ÷ 純仕入数量)・月別総平均法(締めた最後の月の単価) */
export const analyticsStockValuationSchema = v.picklist(["lastPurchase", "totalAverage", "monthlyAverage"]);

/** GET /stock の応答(在庫の分析の行と、在庫金額の合計) */
export const analyticsStockResponseSchema = v.object({
  valuation: analyticsStockValuationSchema,
  /** 総平均法の期間の開始日(最終仕入原価法では null) */
  from: v.nullable(v.string()),
  /** 総平均法の期間の終了日(最終仕入原価法では null) */
  to: v.nullable(v.string()),
  /** 月別総平均法で使う締めた月(最後に締めた月。締めた月が無い時、または他の評価の方法では null) */
  costMonth: v.nullable(v.string()),
  /** 補足の説明(締めた月が無い時の案内など。無ければ null) */
  message: v.nullable(v.string()),
  rows: v.array(analyticsStockRowSchema),
  /** 在庫金額の合計(単価が分かる品目だけの合計。単価不明の品目は含まない) */
  totalStockValue: v.number(),
  /** 単価不明の品目の件数(在庫数量が 0 より多く、unitCost が null の品目。在庫の無い品目は数えない) */
  unknownCostCount: v.number(),
});

/** ABC分析の基準: 売上(純売上)・仕入(純仕入) */
export const analyticsAbcBasisSchema = v.picklist(["sales", "purchases"]);

/** ABC分析の1行(品目ごとの純売上・純仕入。多い順)。金額の名前は基準によって読み替える(売上・仕入) */

export const analyticsAbcRowSchema = v.object({
  rank: v.number(),
  itemId: v.string(),
  itemName: v.nullable(v.string()),
  /** 売上(SALE)の合計、基準が仕入の時は仕入(PURCHASE)の合計(税抜) */
  saleAmount: v.number(),
  /** 返品(RETURN)の合計(税抜) */
  returnAmount: v.number(),
  /** 値引(DISCOUNT)の合計(税抜) */
  discountAmount: v.number(),
  /** 訂正(CORRECTION)の合計(税抜) */
  correctionAmount: v.number(),
  /** 純売上 = 売上 − 返品 − 値引 − 訂正(税抜)。基準が仕入の時は純仕入(仕入 − 返品 − 値引 − 訂正) */
  netAmount: v.number(),
  /** 累積比率(0〜1。プラスの純売上の多い順に、この品目までの合計 ÷ プラスの純売上の合計) */
  cumulativeShare: v.number(),
  /** A(累積 70% 以内)・B(累積 90% 以内)・C(それ以外。純売上が 0 以下の品目を含む) */
  classification: v.picklist(["A", "B", "C"]),
});

/** GET /abc の応答 */
export const analyticsAbcResponseSchema = v.object({
  /** 基準(sales: 売上・純売上 / purchases: 仕入・純仕入) */
  basis: analyticsAbcBasisSchema,
  from: v.string(),
  to: v.string(),
  rows: v.array(analyticsAbcRowSchema),
  /** 純売上(基準が仕入の時は純仕入)の合計(品目ごとの合計。マイナスの品目を含む) */
  netTotal: v.number(),
  /** 累積比率の基準(プラスの純売上の合計) */
  positiveNetTotal: v.number(),
  /** 品目が無い明細(item_id が無い)の純売上(基準が仕入の時は純仕入)。ABC分析の対象外 */
  unassignedAmount: v.number(),
  /** 品目が無い明細の件数 */
  unassignedCount: v.number(),
});

export type AnalyticsBacklogRow = v.InferOutput<typeof analyticsBacklogRowSchema>;
export type AnalyticsStockRow = v.InferOutput<typeof analyticsStockRowSchema>;
export type AnalyticsStockResponse = v.InferOutput<typeof analyticsStockResponseSchema>;
export type AnalyticsStockValuation = v.InferOutput<typeof analyticsStockValuationSchema>;
export type AnalyticsPurchaseBacklogRow = v.InferOutput<typeof analyticsPurchaseBacklogRowSchema>;
export type AnalyticsAbcBasis = v.InferOutput<typeof analyticsAbcBasisSchema>;
export type AnalyticsAbcRow = v.InferOutput<typeof analyticsAbcRowSchema>;
export type AnalyticsAbcResponse = v.InferOutput<typeof analyticsAbcResponseSchema>;
