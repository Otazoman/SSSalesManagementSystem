import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";
import type { QuotesGroupBy } from "shared/analytics/quotes";
import {
  analyticsGroupingSql,
  jstPeriodUnixRange,
  type AnalyticsGroupingColumns,
} from "../sales/sales-aggregation";

export interface QuotesPeriod {
  from: string;
  to: string;
}

export interface QuotesFilters {
  partnerId?: string;
  itemId?: string;
}

/** SQL の集計結果の1行(グループごと)。金額は税抜・円 */
export interface QuotesAggregateRow {
  key: string | null;
  label: string | null;
  amount: number;
  quantity: number;
  count: number;
}

interface RawQuotesAggregateRow {
  key: string | null;
  label: string | null;
  amount: number | null;
  quantity: number | null;
  count: number | null;
}

/** 見積の集計の元の列(見積の明細と見積ヘッダー) */
const QUOTE_COLUMNS: AnalyticsGroupingColumns = {
  date: schema.quotes.quoteDate,
  partnerId: schema.quotes.partnerId,
  itemId: schema.quoteItems.itemId,
  itemName: schema.quoteItems.itemName,
  employeeNumber: schema.quotes.salesPersonEmployeeNumber,
};

/**
 * 見積の条件(承認済みと失注・見積日の期間・取引先・品目)の WHERE 句。
 * 失注(LOST)を含めるのは、失注にした時に過去の見積の実績が減らないようにするため。
 */
function whereSql(period: QuotesPeriod, filters: QuotesFilters): SQL {
  const { start, endExclusive } = jstPeriodUnixRange(period.from, period.to);
  const partnerCondition = filters.partnerId ? sql`AND ${schema.quotes.partnerId} = ${filters.partnerId}` : sql``;
  const itemCondition = filters.itemId ? sql`AND ${schema.quoteItems.itemId} = ${filters.itemId}` : sql``;
  return sql`
    WHERE ${schema.quotes.status} IN ('APPROVED', 'LOST')
      AND ${schema.quotes.quoteDate} >= ${start}
      AND ${schema.quotes.quoteDate} < ${endExclusive}
      ${partnerCondition}
      ${itemCondition}
  `;
}

export class QuotesAnalyticsRepository {
  constructor(private readonly db: AppDb) {}

  /**
   * 承認済み・失注の見積の明細を、見積日(日本時間の日付)と条件で、グループごとに集計する(SQL の GROUP BY)。
   * 金額は明細の金額(税抜)、数量は明細の数量、件数は見積の数(同じ見積の明細は1件にまとめる)。
   */
  async aggregate(period: QuotesPeriod, filters: QuotesFilters, groupBy: QuotesGroupBy | "total"): Promise<QuotesAggregateRow[]> {
    const grouping = analyticsGroupingSql(groupBy, QUOTE_COLUMNS);
    const rows = await this.db.all<RawQuotesAggregateRow>(sql`
      SELECT
        ${grouping.key} AS key,
        ${grouping.label} AS label,
        COALESCE(SUM(${schema.quoteItems.amount}), 0) AS amount,
        COALESCE(SUM(${schema.quoteItems.quantity}), 0) AS quantity,
        COUNT(DISTINCT ${schema.quotes.id}) AS count
      FROM ${schema.quoteItems}
      INNER JOIN ${schema.quotes} ON ${schema.quotes.id} = ${schema.quoteItems.quoteId}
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

  /** 期間と条件に当てはまる見積の件数(全体。グループに分けない) */
  async countDocuments(period: QuotesPeriod, filters: QuotesFilters): Promise<number> {
    const rows = await this.db.all<{ count: number | null }>(sql`
      SELECT COUNT(DISTINCT ${schema.quotes.id}) AS count
      FROM ${schema.quoteItems}
      INNER JOIN ${schema.quotes} ON ${schema.quotes.id} = ${schema.quoteItems.quoteId}
      ${whereSql(period, filters)}
    `);
    return Number(rows[0]?.count ?? 0);
  }
}
