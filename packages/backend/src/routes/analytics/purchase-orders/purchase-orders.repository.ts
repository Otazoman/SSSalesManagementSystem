import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";
import type { PurchaseOrdersGroupBy } from "shared/analytics/purchase-orders";
import {
  analyticsGroupingSql,
  jstPeriodUnixRange,
  type AnalyticsGroupingColumns,
} from "../sales/sales-aggregation";

export interface PurchaseOrdersPeriod {
  from: string;
  to: string;
}

export interface PurchaseOrdersFilters {
  partnerId?: string;
  itemId?: string;
}

/** SQL の集計結果の1行(グループごと)。金額は税抜・円 */
export interface PurchaseOrdersAggregateRow {
  key: string | null;
  label: string | null;
  amount: number;
  quantity: number;
  count: number;
}

interface RawPurchaseOrdersAggregateRow {
  key: string | null;
  label: string | null;
  amount: number | null;
  quantity: number | null;
  count: number | null;
}

/** 発注の集計の元の列(発注の明細と発注ヘッダー)。発注の明細には金額の列が無いため、数量 × 単価で求める */
const PURCHASE_ORDER_COLUMNS: AnalyticsGroupingColumns = {
  date: schema.orders.orderDate,
  partnerId: schema.orders.partnerId,
  itemId: schema.orderItems.itemId,
  itemName: schema.orderItems.itemName,
  employeeNumber: schema.orders.purchasePersonEmployeeNumber,
};

/** 発注の条件(承認済み・発注日の期間・取引先・品目)の WHERE 句 */
function whereSql(period: PurchaseOrdersPeriod, filters: PurchaseOrdersFilters): SQL {
  const { start, endExclusive } = jstPeriodUnixRange(period.from, period.to);
  const partnerCondition = filters.partnerId ? sql`AND ${schema.orders.partnerId} = ${filters.partnerId}` : sql``;
  const itemCondition = filters.itemId ? sql`AND ${schema.orderItems.itemId} = ${filters.itemId}` : sql``;
  return sql`
    WHERE ${schema.orders.status} = 'APPROVED'
      AND ${schema.orders.orderDate} >= ${start}
      AND ${schema.orders.orderDate} < ${endExclusive}
      ${partnerCondition}
      ${itemCondition}
  `;
}

export class PurchaseOrdersAnalyticsRepository {
  constructor(private readonly db: AppDb) {}

  /**
   * 承認済みの発注の明細を、発注日(日本時間の日付)と条件で、グループごとに集計する(SQL の GROUP BY)。
   * 金額は明細の数量 × 単価(税抜)、数量は明細の数量、件数は発注の数(同じ発注の明細は1件にまとめる)。
   */
  async aggregate(
    period: PurchaseOrdersPeriod,
    filters: PurchaseOrdersFilters,
    groupBy: PurchaseOrdersGroupBy | "total",
  ): Promise<PurchaseOrdersAggregateRow[]> {
    const grouping = analyticsGroupingSql(groupBy, PURCHASE_ORDER_COLUMNS);
    const rows = await this.db.all<RawPurchaseOrdersAggregateRow>(sql`
      SELECT
        ${grouping.key} AS key,
        ${grouping.label} AS label,
        COALESCE(SUM(${schema.orderItems.quantity} * ${schema.orderItems.unitPrice}), 0) AS amount,
        COALESCE(SUM(${schema.orderItems.quantity}), 0) AS quantity,
        COUNT(DISTINCT ${schema.orders.id}) AS count
      FROM ${schema.orderItems}
      INNER JOIN ${schema.orders} ON ${schema.orders.id} = ${schema.orderItems.orderId}
      ${grouping.join}
      ${whereSql(period, filters)}
      GROUP BY ${sql.join(grouping.groupBy, sql`, `)}
    `);

    return rows.map((r) => ({
      key: r.key ?? null,
      label: r.label ?? null,
      amount: Number(r.amount ?? 0),
      quantity: Number(r.quantity ?? 0),
      count: Number(r.count ?? 0),
    }));
  }

  /** 期間と条件に当てはまる発注の件数(全体。グループに分けない) */
  async countDocuments(period: PurchaseOrdersPeriod, filters: PurchaseOrdersFilters): Promise<number> {
    const rows = await this.db.all<{ count: number | null }>(sql`
      SELECT COUNT(DISTINCT ${schema.orders.id}) AS count
      FROM ${schema.orderItems}
      INNER JOIN ${schema.orders} ON ${schema.orders.id} = ${schema.orderItems.orderId}
      ${whereSql(period, filters)}
    `);
    return Number(rows[0]?.count ?? 0);
  }
}
