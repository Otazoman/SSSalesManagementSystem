import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";
import type { PurchasesGroupBy } from "shared/analytics/purchases";
import {
  analyticsGroupingSql,
  jstPeriodUnixRange,
  signedAmountSql,
  signedQuantitySql,
  sumByDocumentTypeSql,
  type AnalyticsGroupingColumns,
} from "../sales/sales-aggregation";

export interface PurchasesPeriod {
  from: string;
  to: string;
}

export interface PurchasesFilters {
  partnerId?: string;
  itemId?: string;
}

/** SQL の集計結果の1行(グループごと)。金額は税抜・円。返品・値引・訂正は負の値 */
export interface PurchasesAggregateRow {
  key: string | null;
  label: string | null;
  purchase: number;
  returns: number;
  discounts: number;
  corrections: number;
  netAmount: number;
  netQuantity: number;
  count: number;
}

interface RawPurchasesAggregateRow {
  key: string | null;
  label: string | null;
  purchase: number | null;
  returns: number | null;
  discounts: number | null;
  corrections: number | null;
  net_amount: number | null;
  net_quantity: number | null;
  count: number | null;
}

/** 仕入の集計の元の列(仕入の明細と仕入ヘッダー) */
const PURCHASE_GROUPING_COLUMNS: AnalyticsGroupingColumns = {
  date: schema.purchaseRecognitions.recognitionDate,
  partnerId: schema.purchaseRecognitions.partnerId,
  itemId: schema.purchaseRecognitionItems.itemId,
  itemName: schema.purchaseRecognitionItems.itemName,
  employeeNumber: schema.purchaseRecognitions.purchasePersonEmployeeNumber,
};

/** 仕入の条件(承認済み・仕入日の期間・取引先・品目)の WHERE 句 */
function whereSql(period: PurchasesPeriod, filters: PurchasesFilters): SQL {
  const { start, endExclusive } = jstPeriodUnixRange(period.from, period.to);
  const partnerCondition = filters.partnerId
    ? sql`AND ${schema.purchaseRecognitions.partnerId} = ${filters.partnerId}`
    : sql``;
  const itemCondition = filters.itemId ? sql`AND ${schema.purchaseRecognitionItems.itemId} = ${filters.itemId}` : sql``;
  return sql`
    WHERE ${schema.purchaseRecognitions.status} = 'APPROVED'
      AND ${schema.purchaseRecognitions.recognitionDate} >= ${start}
      AND ${schema.purchaseRecognitions.recognitionDate} < ${endExclusive}
      ${partnerCondition}
      ${itemCondition}
  `;
}

export class PurchasesAnalyticsRepository {
  constructor(private readonly db: AppDb) {}

  /**
   * 承認済みの仕入の明細を、仕入日(日本時間の日付)と条件で、グループごとに集計する(SQL の GROUP BY)。
   * 符号: 売上と同じ決め方(sales-aggregation の signedAmountSql・signedQuantitySql)。
   * 通常伝票(PURCHASE)は金額・数量とも保存値のまま(金額が負の明細は数量 0)。RETURN・CORRECTION は −ABS、DISCOUNT は金額だけ −ABS(数量 0)。
   * 件数は伝票の数(種類を問わず、同じ伝票の明細は1件にまとめる)。
   */
  async aggregate(period: PurchasesPeriod, filters: PurchasesFilters, groupBy: PurchasesGroupBy | "total"): Promise<PurchasesAggregateRow[]> {
    const grouping = analyticsGroupingSql(groupBy, PURCHASE_GROUPING_COLUMNS);
    const documentType = schema.purchaseRecognitions.documentType;
    const amount = schema.purchaseRecognitionItems.amount;
    const quantity = schema.purchaseRecognitionItems.quantity;
    const netAmount = signedAmountSql(documentType, amount, "PURCHASE");
    const netQuantity = signedQuantitySql(documentType, amount, quantity, "PURCHASE");

    const rows = await this.db.all<RawPurchasesAggregateRow>(sql`
      SELECT
        ${grouping.key} AS key,
        ${grouping.label} AS label,
        ${sumByDocumentTypeSql(documentType, netAmount, "PURCHASE")} AS purchase,
        ${sumByDocumentTypeSql(documentType, netAmount, "RETURN")} AS returns,
        ${sumByDocumentTypeSql(documentType, netAmount, "DISCOUNT")} AS discounts,
        ${sumByDocumentTypeSql(documentType, netAmount, "CORRECTION")} AS corrections,
        COALESCE(SUM(${netAmount}), 0) AS net_amount,
        COALESCE(SUM(${netQuantity}), 0) AS net_quantity,
        COUNT(DISTINCT ${schema.purchaseRecognitions.id}) AS count
      FROM ${schema.purchaseRecognitionItems}
      INNER JOIN ${schema.purchaseRecognitions} ON ${schema.purchaseRecognitions.id} = ${schema.purchaseRecognitionItems.purchaseRecognitionId}
      ${grouping.join}
      ${whereSql(period, filters)}
      GROUP BY ${sql.join(grouping.groupBy, sql`, `)}
    `);

    return rows.map((r) => ({
      key: r.key ?? null,
      label: r.label ?? null,
      purchase: Number(r.purchase ?? 0),
      returns: Number(r.returns ?? 0),
      discounts: Number(r.discounts ?? 0),
      corrections: Number(r.corrections ?? 0),
      netAmount: Number(r.net_amount ?? 0),
      netQuantity: Number(r.net_quantity ?? 0),
      count: Number(r.count ?? 0),
    }));
  }

  /** 期間と条件に当てはまる仕入の伝票の件数(全体。グループに分けない) */
  async countDocuments(period: PurchasesPeriod, filters: PurchasesFilters): Promise<number> {
    const rows = await this.db.all<{ count: number | null }>(sql`
      SELECT COUNT(DISTINCT ${schema.purchaseRecognitions.id}) AS count
      FROM ${schema.purchaseRecognitionItems}
      INNER JOIN ${schema.purchaseRecognitions} ON ${schema.purchaseRecognitions.id} = ${schema.purchaseRecognitionItems.purchaseRecognitionId}
      ${whereSql(period, filters)}
    `);
    return Number(rows[0]?.count ?? 0);
  }
}
