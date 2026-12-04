// 入荷・出荷の分析の集計元の列と、集計の単位(GROUP BY と名前の JOIN)。入荷と出荷で同じ集計を使うための対応表。
// 数量は明細の数量、件数は伝票の数。確定(APPROVED)の伝票の明細だけを集計する(集計の条件は movements.repository.ts)。
import { sql, type SQL } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import * as schema from "../../../db/schema";
import type { MovementDirection, MovementGroupBy } from "shared/analytics/movements";
import { analyticsGroupingSql, type AnalyticsGroupingColumns } from "../sales/sales-aggregation";

/** 入荷・出荷の1つの方向の集計元。from は明細と伝票(入荷・出荷)と、紐づく発注・受注の結び付け */
export interface MovementSource {
  from: SQL;
  headerId: AnySQLiteColumn;
  date: AnySQLiteColumn;
  status: AnySQLiteColumn;
  partnerId: AnySQLiteColumn;
  /** 登録した人(伝票の created_by。社員番号) */
  registeredBy: AnySQLiteColumn;
  /** 倉庫の間の移動の相手の倉庫(入荷は移動元 source_warehouse_id、出荷は移動先 destination_warehouse_id)。null なら取引先との入出荷 */
  transferWarehouseId: AnySQLiteColumn;
  /** 受注・発注の担当者の社員番号(入荷は発注、出荷は受注。伝票・指示に紐づく受注・発注が無ければ null) */
  orderPerson: AnySQLiteColumn;
  /** 明細の品目(入荷・出荷の明細は必ず品目を持つ) */
  itemId: AnySQLiteColumn;
  /** 品目名(品目マスタの名前を JOIN する時の代わり。品目 id が無い明細は使わない) */
  itemName: AnySQLiteColumn;
  /** 明細の倉庫(入荷は入庫先、出荷は出庫元。倉庫は伝票ではなく明細に持つ) */
  warehouseId: AnySQLiteColumn;
  /** 明細の数量 */
  quantity: AnySQLiteColumn;
}

/**
 * 入荷: 入荷の明細(item_receipt_items)と入荷の伝票(item_receipt_headers)。
 * 担当者は入荷に紐づく発注(orders.purchase_person_employee_number)。入荷日は received_date。
 * 伝票に発注が無ければ、伝票の入荷指示(item_receipt_instructions)の発注を使う(COALESCE。指示は発注を1つだけ持つ)。
 */
export const RECEIPT_SOURCE: MovementSource = {
  from: sql`FROM ${schema.itemReceiptItems}
    INNER JOIN ${schema.itemReceiptHeaders} ON ${schema.itemReceiptHeaders.id} = ${schema.itemReceiptItems.receiptHeaderId}
    LEFT JOIN ${schema.itemReceiptInstructions} ON ${schema.itemReceiptInstructions.id} = ${schema.itemReceiptHeaders.receiptInstructionId}
    LEFT JOIN ${schema.orders} ON ${schema.orders.id} = COALESCE(${schema.itemReceiptHeaders.orderId}, ${schema.itemReceiptInstructions.orderId})`,
  headerId: schema.itemReceiptHeaders.id,
  date: schema.itemReceiptHeaders.receivedDate,
  status: schema.itemReceiptHeaders.status,
  partnerId: schema.itemReceiptHeaders.partnerId,
  registeredBy: schema.itemReceiptHeaders.createdBy,
  transferWarehouseId: schema.itemReceiptHeaders.sourceWarehouseId,
  orderPerson: schema.orders.purchasePersonEmployeeNumber,
  itemId: schema.itemReceiptItems.itemId,
  itemName: schema.items.name,
  warehouseId: schema.itemReceiptItems.warehouseId,
  quantity: schema.itemReceiptItems.receivedQuantity,
};

/**
 * 出荷: 出荷の明細(item_shipment_items)と出荷の伝票(item_shipment_headers)。
 * 担当者は出荷に紐づく受注(sales_orders.sales_person_employee_number)。出荷日は shipped_date。
 * 伝票に受注が無ければ、伝票の出荷指示(item_shipment_instructions)の受注を使う(COALESCE。指示は受注を1つだけ持つ)。
 */
export const SHIPMENT_SOURCE: MovementSource = {
  from: sql`FROM ${schema.itemShipmentItems}
    INNER JOIN ${schema.itemShipmentHeaders} ON ${schema.itemShipmentHeaders.id} = ${schema.itemShipmentItems.shipmentHeaderId}
    LEFT JOIN ${schema.itemShipmentInstructions} ON ${schema.itemShipmentInstructions.id} = ${schema.itemShipmentHeaders.shipmentInstructionId}
    LEFT JOIN ${schema.salesOrders} ON ${schema.salesOrders.id} = COALESCE(${schema.itemShipmentHeaders.salesOrderId}, ${schema.itemShipmentInstructions.salesOrderId})`,
  headerId: schema.itemShipmentHeaders.id,
  date: schema.itemShipmentHeaders.shippedDate,
  status: schema.itemShipmentHeaders.status,
  partnerId: schema.itemShipmentHeaders.partnerId,
  registeredBy: schema.itemShipmentHeaders.createdBy,
  transferWarehouseId: schema.itemShipmentHeaders.destinationWarehouseId,
  orderPerson: schema.salesOrders.salesPersonEmployeeNumber,
  itemId: schema.itemShipmentItems.itemId,
  itemName: schema.items.name,
  warehouseId: schema.itemShipmentItems.warehouseId,
  quantity: schema.itemShipmentItems.shippedQuantity,
};

export function movementSourceOf(direction: MovementDirection): MovementSource {
  return direction === "receipt" ? RECEIPT_SOURCE : SHIPMENT_SOURCE;
}

/**
 * 区分の SQL: 移動の相手の倉庫があれば倉庫の間の移動(transfer)。無くて取引先があれば取引先との入出荷(partner)。
 * どちらも無ければ取引先なし(noPartner)
 */
export function movementTypeKeySql(source: MovementSource): SQL {
  return sql`CASE
    WHEN ${source.transferWarehouseId} IS NOT NULL THEN 'transfer'
    WHEN ${source.partnerId} IS NOT NULL THEN 'partner'
    ELSE 'noPartner' END`;
}

/** 集計の SQL の部品(key・label は SELECT に、groupBy は GROUP BY に、join は FROM の後ろに入れる) */
export interface MovementGrouping {
  key: SQL;
  label: SQL;
  groupBy: SQL[];
  join: SQL;
}

/**
 * 集計の単位ごとの GROUP BY と名前の取り方。品目の分類・月・取引先・品目は analyticsGroupingSql を使う(売上・受注などと同じ)。
 * 担当者・部門は、入荷・出荷の伝票に紐づく受注・発注の担当者(orderPerson)と、登録した人(registeredBy)で分ける。
 */
export function movementGroupingSql(groupBy: MovementGroupBy | "total", source: MovementSource): MovementGrouping {
  const base: AnalyticsGroupingColumns = {
    date: source.date,
    partnerId: source.partnerId,
    itemId: source.itemId,
    itemName: source.itemName,
    employeeNumber: source.orderPerson,
  };
  switch (groupBy) {
    case "total":
      return analyticsGroupingSql("total", base);
    case "movementType": {
      const key = movementTypeKeySql(source);
      return { key, label: sql`NULL`, groupBy: [key], join: sql`` };
    }
    case "warehouse":
      return {
        key: sql`${source.warehouseId}`,
        label: sql`MAX(${schema.warehouses.name})`,
        groupBy: [sql`${source.warehouseId}`],
        join: sql`LEFT JOIN ${schema.warehouses} ON ${schema.warehouses.id} = ${source.warehouseId}`,
      };
    case "orderPerson":
      return analyticsGroupingSql("person", base);
    case "orderPersonDepartment":
      return analyticsGroupingSql("department", base);
    case "registeredBy":
      return analyticsGroupingSql("person", { ...base, employeeNumber: source.registeredBy });
    case "registeredByDepartment":
      return analyticsGroupingSql("department", { ...base, employeeNumber: source.registeredBy });
    default:
      return analyticsGroupingSql(groupBy, base);
  }
}
