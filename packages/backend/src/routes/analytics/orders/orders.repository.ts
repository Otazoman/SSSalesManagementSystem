import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";
import type { OrdersGroupBy } from "shared/analytics/orders";
import {
  analyticsGroupingSql,
  jstPeriodUnixRange,
  type AnalyticsGroupingColumns,
} from "../sales/sales-aggregation";

export interface OrdersPeriod {
  from: string;
  to: string;
}

export interface OrdersFilters {
  partnerId?: string;
  itemId?: string;
}

/** SQL の集計結果の1行(グループごと)。金額は税抜・円 */
export interface OrdersAggregateRow {
  key: string | null;
  label: string | null;
  amount: number;
  quantity: number;
  count: number;
}

interface RawOrdersAggregateRow {
  key: string | null;
  label: string | null;
  amount: number | null;
  quantity: number | null;
  count: number | null;
}

/** 受注の集計の元の列(受注の明細と受注ヘッダー) */
const ORDER_COLUMNS: AnalyticsGroupingColumns = {
  date: schema.salesOrders.orderDate,
  partnerId: schema.salesOrders.partnerId,
  itemId: schema.salesOrderItems.itemId,
  itemName: schema.salesOrderItems.itemName,
  employeeNumber: schema.salesOrders.salesPersonEmployeeNumber,
};

/** 受注の条件(承認済み・受注日の期間・取引先・品目)の WHERE 句 */
function whereSql(period: OrdersPeriod, filters: OrdersFilters): SQL {
  const { start, endExclusive } = jstPeriodUnixRange(period.from, period.to);
  const partnerCondition = filters.partnerId ? sql`AND ${schema.salesOrders.partnerId} = ${filters.partnerId}` : sql``;
  const itemCondition = filters.itemId ? sql`AND ${schema.salesOrderItems.itemId} = ${filters.itemId}` : sql``;
  return sql`
    WHERE ${schema.salesOrders.status} = 'APPROVED'
      AND ${schema.salesOrders.orderDate} >= ${start}
      AND ${schema.salesOrders.orderDate} < ${endExclusive}
      ${partnerCondition}
      ${itemCondition}
  `;
}

export class OrdersAnalyticsRepository {
  constructor(private readonly db: AppDb) {}

  /**
   * 承認済みの受注の明細を、受注日(日本時間の日付)と条件で、グループごとに集計する(SQL の GROUP BY)。
   * 金額は明細の金額(税抜)、数量は明細の数量、件数は受注の数(同じ受注の明細は1件にまとめる)。
   */
  async aggregate(period: OrdersPeriod, filters: OrdersFilters, groupBy: OrdersGroupBy | "total"): Promise<OrdersAggregateRow[]> {
    const grouping = analyticsGroupingSql(groupBy, ORDER_COLUMNS);
    const rows = await this.db.all<RawOrdersAggregateRow>(sql`
      SELECT
        ${grouping.key} AS key,
        ${grouping.label} AS label,
        COALESCE(SUM(${schema.salesOrderItems.amount}), 0) AS amount,
        COALESCE(SUM(${schema.salesOrderItems.quantity}), 0) AS quantity,
        COUNT(DISTINCT ${schema.salesOrders.id}) AS count
      FROM ${schema.salesOrderItems}
      INNER JOIN ${schema.salesOrders} ON ${schema.salesOrders.id} = ${schema.salesOrderItems.salesOrderId}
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

  /** 期間と条件に当てはまる受注の件数(全体。グループに分けない) */
  async countDocuments(period: OrdersPeriod, filters: OrdersFilters): Promise<number> {
    const rows = await this.db.all<{ count: number | null }>(sql`
      SELECT COUNT(DISTINCT ${schema.salesOrders.id}) AS count
      FROM ${schema.salesOrderItems}
      INNER JOIN ${schema.salesOrders} ON ${schema.salesOrders.id} = ${schema.salesOrderItems.salesOrderId}
      ${whereSql(period, filters)}
    `);
    return Number(rows[0]?.count ?? 0);
  }
}
