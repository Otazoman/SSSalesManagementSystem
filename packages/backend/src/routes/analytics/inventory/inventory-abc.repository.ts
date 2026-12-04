import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";
import { signedAmountSql } from "../sales/sales-aggregation";

// ABC分析の SQL(集計は全て SQL の GROUP BY・ウィンドウ関数で行い、Worker の JS で全件を回さない)
// 基準は売上(sales: 承認済みの売上伝票を売上日で数える)か仕入(purchases: 承認済みの仕入計上を仕入日で数える)。
// 符号の決め方は売上・仕入の分析と同じ(sales-aggregation の signedAmountSql)

export type AbcBasis = "sales" | "purchases";

/** ABC分析の生の行(品目ごとの純額。net_amount の多い順。cumulative_amount はプラスの純額の累積)。金額の列名は基準によらず同じ */
export interface AbcRawRow {
  item_id: string;
  item_name: string | null;
  /** 売上(SALE)または仕入(PURCHASE)の合計 */
  sale_amount: number;
  return_amount: number;
  discount_amount: number;
  correction_amount: number;
  net_amount: number;
  cumulative_amount: number;
  positive_total: number;
}

/**
 * 品目ごとの金額の集計(基準ごと)。金額は税抜の明細の金額。
 * 売上: sales_invoice_items.amount(売上日 invoice_date、承認済み)。
 * 仕入: purchase_recognition_items.amount(仕入日 recognition_date、承認済み)。
 * 内訳の返品・値引・訂正は正の大きさ(ABS)で出す。
 */
function aggregateSql(basis: AbcBasis, fromSec: number, toSec: number): SQL {
  if (basis === "purchases") {
    const documentType = sql`pr.document_type`;
    const amount = sql`pri.amount`;
    return sql`
      SELECT
        pri.item_id AS item_id,
        SUM(CASE WHEN ${documentType} = 'PURCHASE' THEN ${amount} ELSE 0 END) AS sale_amount,
        SUM(CASE WHEN ${documentType} = 'RETURN' THEN ABS(${amount}) ELSE 0 END) AS return_amount,
        SUM(CASE WHEN ${documentType} = 'DISCOUNT' THEN ABS(${amount}) ELSE 0 END) AS discount_amount,
        SUM(CASE WHEN ${documentType} = 'CORRECTION' THEN ABS(${amount}) ELSE 0 END) AS correction_amount,
        SUM(${signedAmountSql(documentType, amount, "PURCHASE")}) AS net_amount
      FROM purchase_recognition_items pri
      INNER JOIN purchase_recognitions pr ON pr.id = pri.purchase_recognition_id
      WHERE pr.status = 'APPROVED'
        AND pr.recognition_date >= ${fromSec}
        AND pr.recognition_date < ${toSec}
        AND pri.item_id IS NOT NULL
      GROUP BY pri.item_id
    `;
  }
  const documentType = sql`si.document_type`;
  const amount = sql`sii.amount`;
  return sql`
    SELECT
      sii.item_id AS item_id,
      SUM(CASE WHEN ${documentType} = 'SALE' THEN ${amount} ELSE 0 END) AS sale_amount,
      SUM(CASE WHEN ${documentType} = 'RETURN' THEN ABS(${amount}) ELSE 0 END) AS return_amount,
      SUM(CASE WHEN ${documentType} = 'DISCOUNT' THEN ABS(${amount}) ELSE 0 END) AS discount_amount,
      SUM(CASE WHEN ${documentType} = 'CORRECTION' THEN ABS(${amount}) ELSE 0 END) AS correction_amount,
      SUM(${signedAmountSql(documentType, amount, "SALE")}) AS net_amount
    FROM sales_invoice_items sii
    INNER JOIN sales_invoices si ON si.id = sii.sales_invoice_id
    WHERE si.status = 'APPROVED'
      AND si.invoice_date >= ${fromSec}
      AND si.invoice_date < ${toSec}
      AND sii.item_id IS NOT NULL
    GROUP BY sii.item_id
  `;
}

/**
 * ABC分析: 期間の純額(売上 or 仕入)を品目ごとに合計する。
 * 売上の数え方は売上・粗利の分析と同じ(承認済みの売上伝票を売上日で数える)。
 * 仕入の数え方は仕入の分析と同じ(承認済みの仕入計上を仕入日で数える)。
 */
export async function findAbcRows(db: AppDb, basis: AbcBasis, fromSec: number, toSec: number): Promise<AbcRawRow[]> {
  return await db.all<AbcRawRow>(sql`
    WITH agg AS (${aggregateSql(basis, fromSec, toSec)}),
    ranked AS (
      SELECT
        agg.item_id,
        agg.sale_amount,
        agg.return_amount,
        agg.discount_amount,
        agg.correction_amount,
        agg.net_amount,
        SUM(CASE WHEN agg.net_amount > 0 THEN agg.net_amount ELSE 0 END)
          OVER (ORDER BY agg.net_amount DESC, agg.item_id ROWS UNBOUNDED PRECEDING) AS cumulative_amount,
        SUM(CASE WHEN agg.net_amount > 0 THEN agg.net_amount ELSE 0 END) OVER () AS positive_total
      FROM agg
    )
    SELECT
      ranked.item_id AS item_id,
      items.name AS item_name,
      ranked.sale_amount AS sale_amount,
      ranked.return_amount AS return_amount,
      ranked.discount_amount AS discount_amount,
      ranked.correction_amount AS correction_amount,
      ranked.net_amount AS net_amount,
      ranked.cumulative_amount AS cumulative_amount,
      ranked.positive_total AS positive_total
    FROM ranked
    LEFT JOIN items ON items.id = ranked.item_id
    ORDER BY ranked.net_amount DESC, ranked.item_id
  `);
}

/** 品目が無い明細(item_id が無い)の純額と件数(ABC分析の対象外として別に返す) */
export async function findAbcUnassigned(
  db: AppDb,
  basis: AbcBasis,
  fromSec: number,
  toSec: number,
): Promise<{ amount: number; count: number }> {
  const rows =
    basis === "purchases"
      ? await db.all<{ amount: number; count: number }>(sql`
          SELECT
            COALESCE(SUM(${signedAmountSql(sql`pr.document_type`, sql`pri.amount`, "PURCHASE")}), 0) AS amount,
            COUNT(*) AS count
          FROM purchase_recognition_items pri
          INNER JOIN purchase_recognitions pr ON pr.id = pri.purchase_recognition_id
          WHERE pr.status = 'APPROVED'
            AND pr.recognition_date >= ${fromSec}
            AND pr.recognition_date < ${toSec}
            AND pri.item_id IS NULL
        `)
      : await db.all<{ amount: number; count: number }>(sql`
          SELECT
            COALESCE(SUM(${signedAmountSql(sql`si.document_type`, sql`sii.amount`, "SALE")}), 0) AS amount,
            COUNT(*) AS count
          FROM sales_invoice_items sii
          INNER JOIN sales_invoices si ON si.id = sii.sales_invoice_id
          WHERE si.status = 'APPROVED'
            AND si.invoice_date >= ${fromSec}
            AND si.invoice_date < ${toSec}
            AND sii.item_id IS NULL
        `);
  return rows[0] ?? { amount: 0, count: 0 };
}
