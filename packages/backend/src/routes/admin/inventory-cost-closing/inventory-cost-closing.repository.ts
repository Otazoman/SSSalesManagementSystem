import { sql } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";

// 在庫の月次の締めの読み取り(締めた月・月の明細・期首の単価)。書き込みは service が SQL の文を batch で実行する

/** 締めた月の1行(警告: その月の仕入が締めた後に更新されているか) */
export interface ClosingRawRow {
  month: string;
  closed_at: number;
  closed_by: string;
  memo: string | null;
  warning: number;
}

/** 締めた月(古い順)。警告は、その月に属する仕入(仕入日の日本時間の月)の更新日時が締めた日時より後にあるかどうか */
export async function findClosings(db: AppDb, month?: string): Promise<ClosingRawRow[]> {
  const monthFilter = month ? sql`WHERE c.month = ${month}` : sql``;
  return db.all<ClosingRawRow>(sql`
    SELECT
      c.month AS month,
      c.closed_at AS closed_at,
      c.closed_by AS closed_by,
      c.memo AS memo,
      EXISTS (
        SELECT 1 FROM purchase_recognitions pr
        WHERE strftime('%Y-%m', pr.recognition_date, 'unixepoch', '+9 hours') = c.month
          AND pr.updated_at > c.closed_at
      ) AS warning
    FROM inventory_cost_closings c
    ${monthFilter}
    ORDER BY c.month
  `);
}

/** 締めた月だけを古い順に(締め・締め直しの計画に使う) */
export async function findClosedMonths(db: AppDb): Promise<string[]> {
  const rows = await db.all<{ month: string }>(sql`SELECT month FROM inventory_cost_closings ORDER BY month`);
  return rows.map((r) => r.month);
}

/** 締めた月の1品目の行(品目名つき) */
export interface MonthlyCostRawRow {
  item_id: string;
  item_name: string | null;
  opening_quantity: number;
  opening_value: number;
  purchase_quantity: number;
  purchase_value: number;
  closing_quantity: number;
  closing_value: number;
  unit_cost: number | null;
}

export async function countMonthlyCostRows(db: AppDb, month: string): Promise<number> {
  const rows = await db.all<{ n: number }>(sql`
    SELECT COUNT(*) AS n FROM item_monthly_costs WHERE month = ${month} AND method = 'MONTHLY_AVERAGE'
  `);
  return Number(rows[0]?.n ?? 0);
}

export async function findMonthlyCostRows(
  db: AppDb,
  month: string,
  limit: number,
  offset: number,
): Promise<MonthlyCostRawRow[]> {
  return db.all<MonthlyCostRawRow>(sql`
    SELECT
      m.item_id AS item_id,
      items.name AS item_name,
      m.opening_quantity AS opening_quantity,
      m.opening_value AS opening_value,
      m.purchase_quantity AS purchase_quantity,
      m.purchase_value AS purchase_value,
      m.closing_quantity AS closing_quantity,
      m.closing_value AS closing_value,
      m.unit_cost AS unit_cost
    FROM item_monthly_costs m
    LEFT JOIN items ON items.id = m.item_id
    WHERE m.month = ${month} AND m.method = 'MONTHLY_AVERAGE'
    ORDER BY m.item_id
    LIMIT ${limit} OFFSET ${offset}
  `);
}

/** 期首の単価の1行(品目名つき) */
export interface OpeningCostRawRow {
  item_id: string;
  item_name: string | null;
  unit_cost: number;
  source: "AUTO" | "CSV";
  updated_at: number;
}

export async function findOpeningCostRows(db: AppDb): Promise<OpeningCostRawRow[]> {
  return db.all<OpeningCostRawRow>(sql`
    SELECT
      oc.item_id AS item_id,
      items.name AS item_name,
      oc.unit_cost AS unit_cost,
      oc.source AS source,
      oc.updated_at AS updated_at
    FROM item_opening_costs oc
    LEFT JOIN items ON items.id = oc.item_id
    ORDER BY oc.item_id
  `);
}

/** 期首の単価の出どころ別の件数 */
export async function countOpeningCostsBySource(db: AppDb): Promise<{ csvCount: number; autoCount: number }> {
  const rows = await db.all<{ source: string; n: number }>(sql`
    SELECT source, COUNT(*) AS n FROM item_opening_costs GROUP BY source
  `);
  return {
    csvCount: Number(rows.find((r) => r.source === "CSV")?.n ?? 0),
    autoCount: Number(rows.find((r) => r.source === "AUTO")?.n ?? 0),
  };
}

/** CSV取込で使う、品目マスタの品目(サービス品目を除く)の ID */
export async function findStockItemIds(db: AppDb): Promise<Set<string>> {
  const rows = await db.all<{ id: string }>(sql`SELECT id FROM items WHERE is_service = 0`);
  return new Set(rows.map((r) => r.id));
}
