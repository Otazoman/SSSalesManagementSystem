import { sql, type SQL } from "drizzle-orm";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import type { AppDb } from "../../../platform/db/create-db";
import { jstMonthStartSec, nextClosingMonth } from "./inventory-cost-closing.months";
import { signedAmountSql, signedQuantitySql } from "../../analytics/sales/sales-aggregation";

/**
 * 文(drizzle の sql)を、D1 の prepared statement にする。db.batch で使うのは D1 の文(db.$client.batch)。
 * drizzle の db.run() の結果は、この版の D1 では batch に入れられないため使わない。
 */
const sqlDialect = new SQLiteAsyncDialect();

export function statementOf(db: AppDb, query: SQL): D1PreparedStatement {
  const { sql: text, params } = sqlDialect.sqlToQuery(query);
  return db.$client.prepare(text).bind(...params);
}

// 在庫の月次の締めの計算の SQL(月ごとに db.batch で1回にまとめる。JS で行を回さず、集計は全て SQL で行う)
//
// 月別総平均法(この月の評価単価):
//   単価 = (月初の金額 + 月中の仕入の金額) ÷ (月初の数量 + 月中の仕入の数量)
//   分母が 0 以下、または分子が負の時は、前月の単価を引き継ぐ(前月も無ければ null)。
// 月初: 最初に締める月は「前月末の在庫数量(stock_transactions の合計)」と期首の単価(item_opening_costs)。
//       2か月目以降は前月の締めの数量・金額。
// 月末の数量: stock_transactions の合計(月末まで・全倉庫・全品質)。金額 = 数量 × 単価(円の整数に四捨五入)。
// 仕入の数え方(承認済みの仕入伝票・仕入日の月)は、売上・仕入の分析と同じ符号の決め方
//   (routes/analytics/sales/sales-aggregation.ts の signedAmountSql・signedQuantitySql を使う):
//   通常仕入(PURCHASE)は金額・数量を保存値のまま(金額が負の明細は数量 0。値引の行は金額だけ減らす)。
//   返品(RETURN)・赤伝(CORRECTION)は −ABS(金額・数量)。値引(DISCOUNT)は −ABS(金額)、数量は 0。
//   区分で符号を決め、入力の符号に左右されないため ABS で判定する。

/** 月の計算に使う、JST の範囲(秒)と前月 */
export interface MonthCalcParams {
  /** 締める月(YYYY-MM) */
  month: string;
  /** 前月(締めた月の中で一つ前)。最初に締める月は null */
  prevMonth: string | null;
  /** 計算した日時(秒) */
  calculatedAtSec: number;
}

/**
 * 期首の単価の自動計算(最初に締める月の前月末の在庫。単価は、最後の仕入の単価 → 無ければその月の仕入の平均単価)
 * 最後の仕入の単価は、通常の仕入(PURCHASE)の行のうち金額が 0 以上・数量が 0 より大きい行の単価(値引の行は使わない。BUG-154)
 */
export function autoOpeningCostStatement(db: AppDb, p: { firstMonth: string; operatorId: string; nowSec: number }) {
  const mStart = jstMonthStartSec(p.firstMonth);
  const openingAmount = signedAmountSql(sql`pr2.document_type`, sql`pri2.amount`, "PURCHASE");
  const openingQty = signedQuantitySql(sql`pr2.document_type`, sql`pri2.amount`, sql`pri2.quantity`, "PURCHASE");
  return statementOf(db, sql`
    INSERT INTO item_opening_costs (item_id, unit_cost, source, created_by, created_at, updated_by, updated_at)
    SELECT x.item_id, x.unit_cost, 'AUTO', ${p.operatorId}, ${p.nowSec}, ${p.operatorId}, ${p.nowSec}
    FROM (
      SELECT
        sb.item_id AS item_id,
        COALESCE(
          (
            SELECT pri.unit_price
            FROM purchase_recognition_items pri
            INNER JOIN purchase_recognitions pr ON pr.id = pri.purchase_recognition_id
            WHERE pr.status = 'APPROVED'
              AND pr.document_type = 'PURCHASE'
              AND pr.recognition_date < ${mStart}
              AND pri.item_id = sb.item_id
              -- 通常仕入の中の値引の行(金額が負)や数量 0 の行は、単価の基準にしない(BUG-154。analytics の LAST_PURCHASE_COST_SQL と同じ条件)
              AND pri.amount >= 0 AND pri.quantity > 0
            ORDER BY pr.recognition_date DESC, pr.created_at DESC, pr.id DESC, pri.sort_order DESC, pri.id DESC
            LIMIT 1
          ),
          (
            SELECT CASE WHEN SUM(${openingQty}) > 0
              THEN ROUND(SUM(${openingAmount}) * 1.0 / SUM(${openingQty}), 2)
            END
            FROM purchase_recognition_items pri2
            INNER JOIN purchase_recognitions pr2 ON pr2.id = pri2.purchase_recognition_id
            WHERE pr2.status = 'APPROVED'
              AND pr2.document_type = 'PURCHASE'
              AND pr2.recognition_date >= ${mStart}
              AND pr2.recognition_date < ${jstMonthStartSec(nextClosingMonth(p.firstMonth))}
              AND pri2.item_id = sb.item_id
          )
        ) AS unit_cost
      FROM (
        SELECT item_id, ROUND(SUM(quantity), 3) AS qty
        FROM stock_transactions
        WHERE created_at < ${mStart}
        GROUP BY item_id
      ) sb
      INNER JOIN items it ON it.id = sb.item_id AND it.is_service = 0
      WHERE sb.qty <> 0
        AND NOT EXISTS (SELECT 1 FROM item_opening_costs oc WHERE oc.item_id = sb.item_id)
    ) x
    WHERE x.unit_cost IS NOT NULL
    ON CONFLICT(item_id) DO NOTHING
  `);
}

/** 締める月の品目別の計算結果を作り直す(その月の行を消してから入れる。2文) */
export function deleteMonthlyCostsStatement(db: AppDb, month: string) {
  return statementOf(db, sql`DELETE FROM item_monthly_costs WHERE month = ${month} AND method = 'MONTHLY_AVERAGE'`);
}

/** 締める月の品目別の計算結果を入れる(INSERT ... SELECT・CTE で一度に計算する) */
export function insertMonthlyCostsStatement(db: AppDb, p: MonthCalcParams) {
  const mStart = jstMonthStartSec(p.month);
  const mEnd = jstMonthStartSec(nextClosingMonth(p.month));
  const prev = p.prevMonth;
  const purchaseDocumentType = sql`pr.document_type`;
  const purchaseAmount = sql`pri.amount`;
  const purchaseQuantity = sql`pri.quantity`;
  return statementOf(db, sql`
    WITH
    cand AS (
      SELECT item_id FROM stock_transactions WHERE created_at < ${mEnd}
      UNION
      SELECT pri.item_id
      FROM purchase_recognition_items pri
      INNER JOIN purchase_recognitions pr ON pr.id = pri.purchase_recognition_id
      WHERE pr.status = 'APPROVED' AND pr.recognition_date < ${mEnd} AND pri.item_id IS NOT NULL
      UNION
      SELECT item_id FROM item_monthly_costs WHERE month = ${prev} AND method = 'MONTHLY_AVERAGE'
    ),
    stock_before AS (
      SELECT item_id, ROUND(SUM(quantity), 3) AS qty
      FROM stock_transactions
      WHERE created_at < ${mStart}
      GROUP BY item_id
    ),
    stock_after AS (
      SELECT item_id, ROUND(SUM(quantity), 3) AS qty
      FROM stock_transactions
      WHERE created_at < ${mEnd}
      GROUP BY item_id
    ),
    purch AS (
      SELECT
        pri.item_id AS item_id,
        ROUND(SUM(${signedQuantitySql(purchaseDocumentType, purchaseAmount, purchaseQuantity, "PURCHASE")}), 3) AS qty,
        ROUND(SUM(${signedAmountSql(purchaseDocumentType, purchaseAmount, "PURCHASE")})) AS val
      FROM purchase_recognition_items pri
      INNER JOIN purchase_recognitions pr ON pr.id = pri.purchase_recognition_id
      WHERE pr.status = 'APPROVED'
        AND pr.recognition_date >= ${mStart}
        AND pr.recognition_date < ${mEnd}
        AND pri.item_id IS NOT NULL
      GROUP BY pri.item_id
    ),
    opening AS (
      SELECT
        cand.item_id AS item_id,
        CASE WHEN ${prev} IS NULL THEN COALESCE(sb.qty, 0) ELSE COALESCE(prevrow.closing_quantity, 0) END AS oq,
        CASE WHEN ${prev} IS NULL THEN ROUND(COALESCE(sb.qty, 0) * COALESCE(oc.unit_cost, 0)) ELSE COALESCE(prevrow.closing_value, 0) END AS ov,
        CASE WHEN ${prev} IS NULL AND COALESCE(sb.qty, 0) <> 0 AND oc.unit_cost IS NULL THEN 0 ELSE 1 END AS opening_known,
        prevrow.unit_cost AS prev_unit
      FROM cand
      LEFT JOIN stock_before sb ON sb.item_id = cand.item_id
      LEFT JOIN item_opening_costs oc ON oc.item_id = cand.item_id
      LEFT JOIN item_monthly_costs prevrow
        ON prevrow.item_id = cand.item_id AND prevrow.month = ${prev} AND prevrow.method = 'MONTHLY_AVERAGE'
    ),
    priced AS (
      SELECT
        o.item_id AS item_id,
        o.oq AS oq,
        o.ov AS ov,
        COALESCE(p.qty, 0) AS pq,
        COALESCE(p.val, 0) AS pv,
        CASE
          WHEN o.opening_known = 1
            AND ROUND(o.oq + COALESCE(p.qty, 0), 3) > 0
            AND (o.ov + COALESCE(p.val, 0)) >= 0
          THEN ROUND((o.ov + COALESCE(p.val, 0)) * 1.0 / ROUND(o.oq + COALESCE(p.qty, 0), 3), 2)
          ELSE o.prev_unit
        END AS unit_cost
      FROM opening o
      LEFT JOIN purch p ON p.item_id = o.item_id
    )
    INSERT INTO item_monthly_costs (
      month, item_id, method, opening_quantity, opening_value, purchase_quantity, purchase_value,
      closing_quantity, closing_value, unit_cost, calculated_at
    )
    SELECT
      ${p.month},
      pc.item_id,
      'MONTHLY_AVERAGE',
      pc.oq,
      pc.ov,
      pc.pq,
      pc.pv,
      COALESCE(sa.qty, 0),
      CASE WHEN pc.unit_cost IS NULL THEN 0 ELSE ROUND(COALESCE(sa.qty, 0) * pc.unit_cost) END,
      pc.unit_cost,
      ${p.calculatedAtSec}
    FROM priced pc
    INNER JOIN items it ON it.id = pc.item_id AND it.is_service = 0
    LEFT JOIN stock_after sa ON sa.item_id = pc.item_id
  `);
}

/** 締めた月の記録(初めての締めは追加し、締め直しは締めた日時と人を更新する。メモは残す) */
export function upsertClosingStatement(db: AppDb, p: { month: string; closedBy: string; closedAtSec: number }) {
  return statementOf(db, sql`
    INSERT INTO inventory_cost_closings (month, closed_by, closed_at, memo)
    VALUES (${p.month}, ${p.closedBy}, ${p.closedAtSec}, NULL)
    ON CONFLICT(month) DO UPDATE SET closed_by = excluded.closed_by, closed_at = excluded.closed_at
  `);
}

/**
 * 期首の単価の CSV 取込(1文。行の数によらず json_each で一度に入れる)。
 * 既存の行は単価・出どころ(CSV)・更新者・更新日時を書き換え、作成者・作成日時は残す。
 */
export function upsertOpeningCostsStatement(
  db: AppDb,
  p: { rowsJson: string; operatorId: string; nowSec: number },
) {
  return statementOf(db, sql`
    INSERT INTO item_opening_costs (item_id, unit_cost, source, created_by, created_at, updated_by, updated_at)
    SELECT json_extract(j.value, '$.itemId'), json_extract(j.value, '$.unitCost'), 'CSV',
      ${p.operatorId}, ${p.nowSec}, ${p.operatorId}, ${p.nowSec}
    FROM json_each(${p.rowsJson}) AS j
    WHERE json_extract(j.value, '$.itemId') IS NOT NULL
    ON CONFLICT(item_id) DO UPDATE SET
      unit_cost = excluded.unit_cost,
      source = 'CSV',
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `);
}
