import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";

// 発注残の SQL(集計は SQL の副問い合わせで行い、Worker の JS で全件を回さない)

/** 発注残の生の行(SQL の列名のまま) */
export interface PurchaseBacklogRawRow {
  purchase_order_id: string;
  order_date: number;
  partner_id: string | null;
  partner_name: string | null;
  order_item_id: string;
  item_id: string;
  item_name: string | null;
  quantity: number;
  received_quantity: number;
  remaining_quantity: number;
  delivery_date: string | null;
}

export interface PurchaseBacklogFilter {
  partnerId?: string;
  itemId?: string;
  /** 発注日の範囲(秒。from 以上・to 未満) */
  orderDateFromSec?: number;
  orderDateToSec?: number;
  /** 納期超過のみ: 納期(回答納期、無ければ希望納期)が、この日(YYYY-MM-DD)より前のもの */
  overdueBefore?: string;
}

/**
 * 発注残: 承認済み発注の明細で、発注数量 − 入荷済数量 > 0 のもの。
 * 入荷済数量は発注の画面(purchase-order-receipt.service の入荷の残数量)と同じ数え方
 * (ReceiptsRepository.getReceivedQuantitiesByOrderItemIds と同じ: item_receipt_items を item_receipt_headers と結び、
 * 状態が APPROVED のものだけ合計する)。仕入計上の数量は含まない。
 * サービス品目・品目マスタに無い明細(item_id が NULL)は、内部結合で除く(入荷の対象外のため)。
 * 納期は明細の回答納期、無ければ希望納期(発注のヘッダーの納期は帳票印字用の自由文言のため使わない)。
 */
export async function findPurchaseBacklogRows(db: AppDb, filter: PurchaseBacklogFilter): Promise<PurchaseBacklogRawRow[]> {
  const received = sql`COALESCE((
    SELECT ROUND(SUM(iri.received_quantity), 3)
    FROM item_receipt_items iri
    INNER JOIN item_receipt_headers irh ON irh.id = iri.receipt_header_id
    WHERE iri.order_item_id = oi.id AND irh.status = 'APPROVED'
  ), 0)`;
  const dueDate = sql`COALESCE(oi.answered_delivery_date, oi.requested_delivery_date)`;

  const conditions: SQL[] = [
    sql`o.status = 'APPROVED'`,
    sql`items.is_service = 0`,
    sql`ROUND(oi.quantity - ${received}, 3) > 0`,
  ];
  if (filter.partnerId) conditions.push(sql`o.partner_id = ${filter.partnerId}`);
  if (filter.itemId) conditions.push(sql`oi.item_id = ${filter.itemId}`);
  if (filter.orderDateFromSec !== undefined) conditions.push(sql`o.order_date >= ${filter.orderDateFromSec}`);
  if (filter.orderDateToSec !== undefined) conditions.push(sql`o.order_date < ${filter.orderDateToSec}`);
  if (filter.overdueBefore !== undefined) conditions.push(sql`${dueDate} < ${filter.overdueBefore}`);

  return await db.all<PurchaseBacklogRawRow>(sql`
    SELECT
      o.id AS purchase_order_id,
      o.order_date AS order_date,
      o.partner_id AS partner_id,
      p.name AS partner_name,
      oi.id AS order_item_id,
      oi.item_id AS item_id,
      items.name AS item_name,
      oi.quantity AS quantity,
      ${received} AS received_quantity,
      ROUND(oi.quantity - ${received}, 3) AS remaining_quantity,
      ${dueDate} AS delivery_date
    FROM order_items oi
    INNER JOIN orders o ON o.id = oi.order_id
    INNER JOIN items ON items.id = oi.item_id
    LEFT JOIN partners p ON p.id = o.partner_id
    WHERE ${sql.join(conditions, sql` AND `)}
    ORDER BY o.order_date, o.id, oi.sort_order
  `);
}
