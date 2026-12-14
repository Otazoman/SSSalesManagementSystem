import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";
import type { PurchaseRequestsGroupBy } from "shared/analytics/purchase-requests";
import {
  analyticsGroupingSql,
  jstPeriodUnixRange,
  type AnalyticsGroupingColumns,
} from "../sales/sales-aggregation";

export interface PurchaseRequestsPeriod {
  from: string;
  to: string;
}

export interface PurchaseRequestsFilters {
  partnerId?: string;
  itemId?: string;
}

/** SQL の集計結果の1行(グループごと)。金額は税抜・円 */
export interface PurchaseRequestsAggregateRow {
  key: string | null;
  label: string | null;
  amount: number;
  quantity: number;
  count: number;
}

interface RawPurchaseRequestsAggregateRow {
  key: string | null;
  label: string | null;
  amount: number | null;
  quantity: number | null;
  count: number | null;
}

/**
 * 購買申請の集計の元の列(購買申請の明細と購買申請ヘッダー)。
 * 日付は登録日時(申請日)、担当者は申請者、部門は申請部署(申請者の所属部門ではない)。
 */
const PURCHASE_REQUEST_COLUMNS: AnalyticsGroupingColumns = {
  date: schema.purchaseRequests.createdAt,
  partnerId: schema.purchaseRequests.partnerId,
  itemId: schema.purchaseRequestItems.itemId,
  itemName: schema.purchaseRequestItems.itemName,
  employeeNumber: schema.purchaseRequests.applicantId,
  departmentSurrogateId: schema.purchaseRequests.departmentSurrogateId,
};

/** 購買申請の条件(承認済み・申請日の期間・取引先・品目)の WHERE 句 */
function whereSql(period: PurchaseRequestsPeriod, filters: PurchaseRequestsFilters): SQL {
  const { start, endExclusive } = jstPeriodUnixRange(period.from, period.to);
  const partnerCondition = filters.partnerId ? sql`AND ${schema.purchaseRequests.partnerId} = ${filters.partnerId}` : sql``;
  const itemCondition = filters.itemId ? sql`AND ${schema.purchaseRequestItems.itemId} = ${filters.itemId}` : sql``;
  return sql`
    WHERE ${schema.purchaseRequests.status} = 'APPROVED'
      AND ${schema.purchaseRequests.createdAt} >= ${start}
      AND ${schema.purchaseRequests.createdAt} < ${endExclusive}
      ${partnerCondition}
      ${itemCondition}
  `;
}

export class PurchaseRequestsAnalyticsRepository {
  constructor(private readonly db: AppDb) {}

  /**
   * 承認済みの購買申請の明細を、申請日(登録日時の日本時間の日付)と条件で、グループごとに集計する(SQL の GROUP BY)。
   * 金額は明細の数量 × 見積単価(税抜)、数量は明細の数量、件数は購買申請の数(同じ申請の明細は1件にまとめる)。
   */
  async aggregate(
    period: PurchaseRequestsPeriod,
    filters: PurchaseRequestsFilters,
    groupBy: PurchaseRequestsGroupBy | "total",
  ): Promise<PurchaseRequestsAggregateRow[]> {
    const grouping = analyticsGroupingSql(groupBy, PURCHASE_REQUEST_COLUMNS);
    const rows = await this.db.all<RawPurchaseRequestsAggregateRow>(sql`
      SELECT
        ${grouping.key} AS key,
        ${grouping.label} AS label,
        COALESCE(SUM(${schema.purchaseRequestItems.quantity} * ${schema.purchaseRequestItems.estimatedUnitPrice}), 0) AS amount,
        COALESCE(SUM(${schema.purchaseRequestItems.quantity}), 0) AS quantity,
        COUNT(DISTINCT ${schema.purchaseRequests.id}) AS count
      FROM ${schema.purchaseRequestItems}
      INNER JOIN ${schema.purchaseRequests} ON ${schema.purchaseRequests.id} = ${schema.purchaseRequestItems.requestId}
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

  /** 期間と条件に当てはまる購買申請の件数(全体。グループに分けない) */
  async countDocuments(period: PurchaseRequestsPeriod, filters: PurchaseRequestsFilters): Promise<number> {
    const rows = await this.db.all<{ count: number | null }>(sql`
      SELECT COUNT(DISTINCT ${schema.purchaseRequests.id}) AS count
      FROM ${schema.purchaseRequestItems}
      INNER JOIN ${schema.purchaseRequests} ON ${schema.purchaseRequests.id} = ${schema.purchaseRequestItems.requestId}
      ${whereSql(period, filters)}
    `);
    return Number(rows[0]?.count ?? 0);
  }
}
