import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";
import { signedAmountSql, signedQuantitySql } from "../sales/sales-aggregation";

// 受注残・在庫・ABC分析の SQL(集計は全て SQL の GROUP BY・ウィンドウ関数で行い、Worker の JS で全件を回さない)
// 日時の列(mode: timestamp)は秒の整数で保存されている。範囲の境界も秒で渡す

/** 受注残の生の行(SQL の列名のまま) */
export interface BacklogRawRow {
  sales_order_id: string;
  order_date: number;
  partner_id: string | null;
  partner_name: string | null;
  sales_order_item_id: string;
  item_id: string;
  item_name: string | null;
  quantity: number;
  shipped_quantity: number;
  remaining_quantity: number;
  reserved_quantity: number;
  delivery_date: string | null;
}

export interface BacklogFilter {
  partnerId?: string;
  itemId?: string;
  /** 受注日の範囲(秒。from 以上・to 未満) */
  orderDateFromSec?: number;
  orderDateToSec?: number;
}

/**
 * 受注残: 承認済み受注の明細で、受注数量 − 出荷済み数量 > 0 のもの。
 * 出荷済み数量は sales-order.repository.ts の getShippedQuantitiesByOrderItemIds と同じ数え方
 * (item_shipment_items を item_shipment_headers と結び、status が APPROVED のものだけ合計する。出荷指示の指示数量は含まない)。
 * 出荷済み数量の基準は is_sales_invoice_requires_shipment(売上の請求の基準)に影響されない(受注残は出荷の基準のため)。
 * サービス品目・品目マスタに無い明細(item_id が NULL)は、内部結合で除く。
 */
export async function findBacklogRows(db: AppDb, filter: BacklogFilter): Promise<BacklogRawRow[]> {
  const shipped = sql`COALESCE((
    SELECT ROUND(SUM(isi.shipped_quantity), 3)
    FROM item_shipment_items isi
    INNER JOIN item_shipment_headers ish ON ish.id = isi.shipment_header_id
    WHERE isi.sales_order_item_id = soi.id AND ish.status = 'APPROVED'
  ), 0)`;
  const reserved = sql`COALESCE((
    SELECT ROUND(SUM(sor.reserved_quantity), 3)
    FROM sales_order_item_reservations sor
    WHERE sor.sales_order_item_id = soi.id
  ), 0)`;

  const conditions: SQL[] = [
    sql`so.status = 'APPROVED'`,
    sql`items.is_service = 0`,
    sql`ROUND(soi.quantity - ${shipped}, 3) > 0`,
  ];
  if (filter.partnerId) conditions.push(sql`so.partner_id = ${filter.partnerId}`);
  if (filter.itemId) conditions.push(sql`soi.item_id = ${filter.itemId}`);
  if (filter.orderDateFromSec !== undefined) conditions.push(sql`so.order_date >= ${filter.orderDateFromSec}`);
  if (filter.orderDateToSec !== undefined) conditions.push(sql`so.order_date < ${filter.orderDateToSec}`);

  const result = await db.all<BacklogRawRow>(sql`
    SELECT
      so.id AS sales_order_id,
      so.order_date AS order_date,
      so.partner_id AS partner_id,
      p.name AS partner_name,
      soi.id AS sales_order_item_id,
      soi.item_id AS item_id,
      items.name AS item_name,
      soi.quantity AS quantity,
      ${shipped} AS shipped_quantity,
      ROUND(soi.quantity - ${shipped}, 3) AS remaining_quantity,
      ${reserved} AS reserved_quantity,
      soi.delivery_date AS delivery_date
    FROM sales_order_items soi
    INNER JOIN sales_orders so ON so.id = soi.sales_order_id
    INNER JOIN items ON items.id = soi.item_id
    LEFT JOIN partners p ON p.id = so.partner_id
    WHERE ${sql.join(conditions, sql` AND `)}
    ORDER BY so.order_date, so.id, soi.sort_order
  `);
  return result;
}

/** 在庫の分析の生の行(品目ごと。評価単価・在庫金額と、在庫金額の合計・単価不明の件数は全行に同じ値が入る) */
export interface StockRawRow {
  item_id: string;
  item_name: string | null;
  stock_quantity: number;
  reserved_quantity: number;
  last_moved_sec: number | null;
  unit_cost: number | null;
  stock_value: number | null;
  total_stock_value: number | null;
  unknown_cost_count: number;
}

/** 評価単価の数え方。最終仕入原価法は今日(asOfEndSec の前)までの最新の仕入、総平均法は期間の純仕入の平均、月別総平均法は締めた月の単価 */
export type StockCostFilter =
  | { method: "lastPurchase"; asOfEndSec: number }
  | { method: "totalAverage"; fromSec: number; toSec: number }
  | { method: "monthlyAverage"; month: string | null };

/** 最後に締めた月(在庫の月次の締め。締めた月が無ければ null) */
export async function findLatestClosedMonth(db: AppDb): Promise<string | null> {
  const rows = await db.all<{ month: string | null }>(sql`SELECT MAX(month) AS month FROM inventory_cost_closings`);
  return rows[0]?.month ?? null;
}

/**
 * 月別総平均法の評価単価(品目ごと)。締めた月の item_monthly_costs.unit_cost。月が無い時は行が無い(全て単価不明)。
 */
const MONTHLY_AVERAGE_COST_SQL = (month: string | null) => sql`
  SELECT item_id, unit_cost
  FROM item_monthly_costs
  WHERE month = ${month} AND method = 'MONTHLY_AVERAGE'
`;

export interface StockFilter {
  warehouseId?: string;
  /** この秒より前(以下)に動いた品目、または一度も動いていない品目だけを返す */
  lastMovedAtOrBeforeSec?: number;
  cost: StockCostFilter;
}

/**
 * 最終仕入原価法の評価単価(品目ごと)。
 * 承認済み(APPROVED)の通常仕入(PURCHASE)の明細のうち、仕入日が asOfEndSec より前のもので、
 * 仕入日 → 作成日時 → 伝票の id → 明細の並び順 → 明細の id の降順で最初の1行の単価。
 * 返品・値引・訂正は単価の決め方に使わない。
 */
const LAST_PURCHASE_COST_SQL = (asOfEndSec: number) => sql`
  SELECT item_id, unit_price AS unit_cost
  FROM (
    SELECT
      pri.item_id AS item_id,
      pri.unit_price AS unit_price,
      ROW_NUMBER() OVER (
        PARTITION BY pri.item_id
        ORDER BY pr.recognition_date DESC, pr.created_at DESC, pr.id DESC, pri.sort_order DESC, pri.id DESC
      ) AS rn
    FROM purchase_recognition_items pri
    INNER JOIN purchase_recognitions pr ON pr.id = pri.purchase_recognition_id
    WHERE pr.document_type = 'PURCHASE'
      AND pr.status = 'APPROVED'
      AND pr.recognition_date < ${asOfEndSec}
      AND pri.item_id IS NOT NULL
  ) ranked
  WHERE ranked.rn = 1
`;

/**
 * 総平均法の評価単価(品目ごと)。期間(from 以上・to 未満)の承認済み仕入の純額 ÷ 純数量。
 * 純額・純数量の符号は売上・仕入の分析と同じ(sales-aggregation の signedAmountSql・signedQuantitySql):
 * 通常伝票(PURCHASE)は保存値のまま(金額が負の明細は数量 0)、返品(RETURN)・赤伝(CORRECTION)は −ABS、
 * 値引(DISCOUNT)は金額だけ −ABS(数量 0)。
 * 純数量が 0 以下、または純額が負の品目は単価が分からないため null
 * (マイナスの単価にしない)。
 */
const TOTAL_AVERAGE_COST_SQL = (fromSec: number, toSec: number) => {
  const documentType = sql`pr.document_type`;
  const amount = sql`pri.amount`;
  const quantity = sql`pri.quantity`;
  return sql`
    SELECT
      purchase_net.item_id AS item_id,
      CASE WHEN purchase_net.net_quantity > 0 AND purchase_net.net_amount >= 0
        THEN ROUND(purchase_net.net_amount * 1.0 / purchase_net.net_quantity, 2)
      END AS unit_cost
    FROM (
      SELECT
        pri.item_id AS item_id,
        SUM(${signedAmountSql(documentType, amount, "PURCHASE")}) AS net_amount,
        ROUND(SUM(${signedQuantitySql(documentType, amount, quantity, "PURCHASE")}), 3) AS net_quantity
      FROM purchase_recognition_items pri
      INNER JOIN purchase_recognitions pr ON pr.id = pri.purchase_recognition_id
      WHERE pr.status = 'APPROVED'
        AND pr.document_type IN ('PURCHASE', 'RETURN', 'DISCOUNT', 'CORRECTION')
        AND pr.recognition_date >= ${fromSec}
        AND pr.recognition_date < ${toSec}
        AND pri.item_id IS NOT NULL
      GROUP BY pri.item_id
    ) purchase_net
  `;
};

/**
 * 在庫の分析(品目ごと)。
 * - 在庫数量: stocks の品質区分 NORMAL の合計(stock-reservation の利用可能数量と同じ数え方)
 * - 引当済み数量: 倉庫単位の受注在庫引当(warehouse_stock_reservations)。倉庫を絞らない時は、
 *   品目単位の旧方式の引当(item_stock_reservations。リリース前の受注だけが使う)も足す
 * - 最後に動いた日: stock_transactions.created_at の最大
 * - 評価単価: filter.cost の方法で品目ごとに1つ(承認済み仕入の集計。仕入の無い品目は null)
 * - 在庫金額: 在庫数量 × 評価単価を円の整数に四捨五入。評価単価が null なら null
 * - 在庫金額の合計・単価不明の件数: 同じ SQL の窓関数で全行に付ける(合計は単価が分かる品目だけ。
 *   単価不明の件数は在庫数量が 0 より多い品目だけを数える)
 * 期首在庫の金額は含まない(期首の評価額を保存していないため)。
 * サービス品目は在庫を持たないため除く。在庫の行も履歴も無い品目は対象外。
 */
export async function findStockRows(db: AppDb, filter: StockFilter): Promise<StockRawRow[]> {
  const warehouseId = filter.warehouseId ?? null;
  const stockWhere = sql`WHERE quality_status = 'NORMAL'${warehouseId ? sql` AND warehouse_id = ${warehouseId}` : sql``}`;
  const txWhere = warehouseId ? sql`WHERE warehouse_id = ${warehouseId}` : sql``;
  const reservationWhere = warehouseId ? sql`WHERE warehouse_id = ${warehouseId}` : sql``;
  const legacyReserved = warehouseId ? sql`0` : sql`COALESCE(leg.reserved_quantity, 0)`;
  const staleWhere = filter.lastMovedAtOrBeforeSec !== undefined
    ? sql`AND (tx.last_moved_sec IS NULL OR tx.last_moved_sec <= ${filter.lastMovedAtOrBeforeSec})`
    : sql``;
  const costCte = filter.cost.method === "lastPurchase"
    ? LAST_PURCHASE_COST_SQL(filter.cost.asOfEndSec)
    : filter.cost.method === "totalAverage"
      ? TOTAL_AVERAGE_COST_SQL(filter.cost.fromSec, filter.cost.toSec)
      : MONTHLY_AVERAGE_COST_SQL(filter.cost.month);

  const result = await db.all<StockRawRow>(sql`
    WITH stock_agg AS (
      SELECT item_id, SUM(quantity) AS stock_quantity
      FROM stocks
      ${stockWhere}
      GROUP BY item_id
    ),
    tx_agg AS (
      SELECT item_id, MAX(created_at) AS last_moved_sec
      FROM stock_transactions
      ${txWhere}
      GROUP BY item_id
    ),
    res_agg AS (
      SELECT item_id, SUM(reserved_quantity) AS reserved_quantity
      FROM warehouse_stock_reservations
      ${reservationWhere}
      GROUP BY item_id
    ),
    cost_agg AS (
      ${costCte}
    ),
    valued AS (
      SELECT
        items.id AS item_id,
        items.name AS item_name,
        COALESCE(stock_agg.stock_quantity, 0) AS stock_quantity,
        COALESCE(res_agg.reserved_quantity, 0) + ${legacyReserved} AS reserved_quantity,
        tx.last_moved_sec AS last_moved_sec,
        cost_agg.unit_cost AS unit_cost,
        CASE WHEN cost_agg.unit_cost IS NULL THEN NULL
          ELSE ROUND(COALESCE(stock_agg.stock_quantity, 0) * cost_agg.unit_cost)
        END AS stock_value
      FROM items
      LEFT JOIN stock_agg ON stock_agg.item_id = items.id
      LEFT JOIN tx_agg tx ON tx.item_id = items.id
      LEFT JOIN res_agg ON res_agg.item_id = items.id
      LEFT JOIN item_stock_reservations leg ON leg.item_id = items.id
      LEFT JOIN cost_agg ON cost_agg.item_id = items.id
      WHERE items.is_service = 0
        AND (stock_agg.item_id IS NOT NULL OR tx.item_id IS NOT NULL)
        ${staleWhere}
    )
    SELECT
      valued.item_id AS item_id,
      valued.item_name AS item_name,
      valued.stock_quantity AS stock_quantity,
      valued.reserved_quantity AS reserved_quantity,
      valued.last_moved_sec AS last_moved_sec,
      valued.unit_cost AS unit_cost,
      valued.stock_value AS stock_value,
      SUM(valued.stock_value) OVER () AS total_stock_value,
      SUM(CASE WHEN valued.unit_cost IS NULL AND valued.stock_quantity > 0 THEN 1 ELSE 0 END) OVER () AS unknown_cost_count
    FROM valued
    ORDER BY valued.item_id
  `);
  return result;
}

/** ABC分析の生の行(品目ごとの純売上。net_amount の多い順。cumulative_amount はプラスの純売上の累積) */
export interface AbcRawRow {
  item_id: string;
  item_name: string | null;
  sale_amount: number;
  return_amount: number;
  discount_amount: number;
  correction_amount: number;
  net_amount: number;
  cumulative_amount: number;
  positive_total: number;
}

/**
 * ABC分析: 期間の純売上を品目ごとに合計する。
 * 売上の数え方は売上・粗利の分析と同じ(承認済み(APPROVED)の売上伝票を、売上日(invoice_date)で数える。
 * 金額は税抜の明細 sales_invoice_items.amount。純額の符号は売上と同じ(SALE は保存値のまま、RETURN・DISCOUNT・CORRECTION は −ABS)。
 * 内訳の返品・値引・訂正は正の大きさ(ABS)で出す。
 * 売上・粗利の分析の実装を共通化する時は、この SQL もそちらに寄せてよい。
 */
export async function findAbcRows(db: AppDb, fromSec: number, toSec: number): Promise<AbcRawRow[]> {
  const result = await db.all<AbcRawRow>(sql`
    WITH agg AS (
      SELECT
        sii.item_id AS item_id,
        SUM(CASE WHEN si.document_type = 'SALE' THEN sii.amount ELSE 0 END) AS sale_amount,
        SUM(CASE WHEN si.document_type = 'RETURN' THEN ABS(sii.amount) ELSE 0 END) AS return_amount,
        SUM(CASE WHEN si.document_type = 'DISCOUNT' THEN ABS(sii.amount) ELSE 0 END) AS discount_amount,
        SUM(CASE WHEN si.document_type = 'CORRECTION' THEN ABS(sii.amount) ELSE 0 END) AS correction_amount,
        SUM(${signedAmountSql(sql`si.document_type`, sql`sii.amount`, "SALE")}) AS net_amount
      FROM sales_invoice_items sii
      INNER JOIN sales_invoices si ON si.id = sii.sales_invoice_id
      WHERE si.status = 'APPROVED'
        AND si.invoice_date >= ${fromSec}
        AND si.invoice_date < ${toSec}
        AND sii.item_id IS NOT NULL
      GROUP BY sii.item_id
    ),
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
  return result;
}

/** 品目が無い明細(item_id が無い)の純売上と件数(ABC分析の対象外として別に返す) */
export async function findAbcUnassigned(
  db: AppDb,
  fromSec: number,
  toSec: number,
): Promise<{ amount: number; count: number }> {
  const rows = await db.all<{ amount: number; count: number }>(sql`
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
