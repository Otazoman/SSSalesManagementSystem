import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";
import type { MovementGroupBy, MovementType } from "shared/analytics/movements";
import { jstPeriodUnixRange } from "../sales/sales-aggregation";
import { movementGroupingSql, type MovementSource } from "./movement-sources";

export interface MovementsPeriod {
  from: string;
  to: string;
}

export interface MovementsFilters {
  partnerId?: string;
  itemId?: string;
  warehouseId?: string;
  movementType: MovementType;
}

/** SQL の集計結果の1行(グループごと)。数量は明細の数量の合計、件数は伝票の数 */
export interface MovementsAggregateRow {
  key: string | null;
  label: string | null;
  quantity: number;
  count: number;
}

interface RawMovementsAggregateRow {
  key: string | null;
  label: string | null;
  quantity: number | null;
  count: number | null;
}

/**
 * 入荷・出荷の集計(方向ごとの集計元 source を受け取る)。条件は確定(APPROVED)の伝票・伝票の日付(日本時間)・
 * 取引先・品目・倉庫(明細の倉庫)・区分。すべて SQL の WHERE と GROUP BY で行う。
 */
export class MovementsAnalyticsRepository {
  constructor(
    private readonly db: AppDb,
    private readonly source: MovementSource,
  ) {}

  /** 条件の WHERE 句。区分は、移動の相手の倉庫・取引先の有無で分ける(all なら絞らない。movementTypeKeySql と同じ条件) */
  private whereSql(period: MovementsPeriod, filters: MovementsFilters): SQL {
    const { start, endExclusive } = jstPeriodUnixRange(period.from, period.to);
    const s = this.source;
    const partnerCondition = filters.partnerId ? sql`AND ${s.partnerId} = ${filters.partnerId}` : sql``;
    const itemCondition = filters.itemId ? sql`AND ${s.itemId} = ${filters.itemId}` : sql``;
    const warehouseCondition = filters.warehouseId ? sql`AND ${s.warehouseId} = ${filters.warehouseId}` : sql``;
    const typeCondition =
      filters.movementType === "partner"
        ? sql`AND ${s.transferWarehouseId} IS NULL AND ${s.partnerId} IS NOT NULL`
        : filters.movementType === "transfer"
          ? sql`AND ${s.transferWarehouseId} IS NOT NULL`
          : filters.movementType === "noPartner"
            ? sql`AND ${s.transferWarehouseId} IS NULL AND ${s.partnerId} IS NULL`
            : sql``;
    return sql`
      WHERE ${s.status} = 'APPROVED'
        AND ${s.date} >= ${start}
        AND ${s.date} < ${endExclusive}
        ${partnerCondition}
        ${itemCondition}
        ${warehouseCondition}
        ${typeCondition}
    `;
  }

  /** 条件に当てはまる明細を、グループごとに集計する(SQL の GROUP BY)。total は全体(グループに分けない) */
  async aggregate(period: MovementsPeriod, filters: MovementsFilters, groupBy: MovementGroupBy | "total"): Promise<MovementsAggregateRow[]> {
    const grouping = movementGroupingSql(groupBy, this.source);
    const s = this.source;
    const rows = await this.db.all<RawMovementsAggregateRow>(sql`
      SELECT
        ${grouping.key} AS key,
        ${grouping.label} AS label,
        COALESCE(SUM(${s.quantity}), 0) AS quantity,
        COUNT(DISTINCT ${s.headerId}) AS count
      ${s.from}
      ${grouping.join}
      ${this.whereSql(period, filters)}
      GROUP BY ${sql.join(grouping.groupBy, sql`, `)}
    `);

    return rows.map((r) => ({
      key: r.key ?? null,
      label: r.label ?? null,
      quantity: Number(r.quantity ?? 0),
      count: Number(r.count ?? 0),
    }));
  }

  /** 条件に当てはまる伝票の件数(全体。グループに分けない) */
  async countDocuments(period: MovementsPeriod, filters: MovementsFilters): Promise<number> {
    const s = this.source;
    const rows = await this.db.all<{ count: number | null }>(sql`
      SELECT COUNT(DISTINCT ${s.headerId}) AS count
      ${s.from}
      ${this.whereSql(period, filters)}
    `);
    return Number(rows[0]?.count ?? 0);
  }
}
