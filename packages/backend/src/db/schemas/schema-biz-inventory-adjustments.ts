// ==========================================
// schema-biz-inventory-adjustments.ts: 在庫の調整の業務テーブル(棚卸・品質区分の変更・廃棄・返品・倉庫間移動・一時保管)
// ==========================================

import {
  sqliteTable,
  text,
  integer,
  real,
} from "drizzle-orm/sqlite-core";
import { partners, items, accounts, warehouses } from "./schema-core";
import { approvalFlows } from "./schema-workflow";
import { withAuditColumns } from "./schema-helpers";

// Item6 Phase6-3: 棚卸(在庫調整)。入出庫と異なり複数行を束ねて1申請にする業務要件が無く、
// 「1ロケーション=1品目」という既存制約とも整合するため、ヘッダー+明細ではなく
// 1行=1回の棚卸実施(1ロケーション×1品目)のフラットな構造にする。
export const stockAudits = sqliteTable("stock_audits", {
  id: text("id").primaryKey(),
  itemId: text("item_id")
    .notNull()
    .references(() => items.id),
  warehouseId: text("warehouse_id").notNull(),
  locationId: text("location_id").notNull(),
  lotNumber: text("lot_number").notNull().default("NONE"),
  accountCode: text("account_code")
    .notNull()
    .references(() => accounts.code),
  qualityStatus: text("quality_status").notNull().default("NORMAL"),
  // 実施時点のstocks.quantityスナップショット(未登録在庫なら0)
  theoreticalQuantity: real("theoretical_quantity").notNull(),
  // 実棚数(手入力)
  countedQuantity: real("counted_quantity").notNull(),
  // counted - theoretical(符号付き)。stock_transactions.quantityにそのまま渡す
  differenceQuantity: real("difference_quantity").notNull(),
  status: text("status").notNull().default("UNAPPROVED"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  memo: text("memo"),
  qrCodeKey: text("qr_code_key"),
  createdBy: text("created_by").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

// Item6 Phase6-3: 品質区分変更(破損・不良品管理)。stock_auditsと同様、1行=1回の
// 変更実施(1ロケーション×1品目×1移動)のフラットな構造。良品⇔破損品/検品待ちの
// どちらの向きの変更も在庫価値評価に影響するため承認対象とする(is_damage_approval_enabled)。
// targetTypeは入出庫と同じ"inventory_stock"を共有する(inventory-stock.adapter.ts参照)。
export const stockReclassifications = sqliteTable("stock_reclassifications", {
  id: text("id").primaryKey(),
  itemId: text("item_id")
    .notNull()
    .references(() => items.id),
  warehouseId: text("warehouse_id").notNull(),
  locationId: text("location_id").notNull(),
  lotNumber: text("lot_number").notNull().default("NONE"),
  accountCode: text("account_code")
    .notNull()
    .references(() => accounts.code),
  fromQualityStatus: text("from_quality_status").notNull(),
  toQualityStatus: text("to_quality_status").notNull(),
  quantity: real("quantity").notNull(),
  status: text("status").notNull().default("UNAPPROVED"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  memo: text("memo"),
  createdBy: text("created_by").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

// Item6 Phase6-3-3: 廃棄決定。在庫を最終的に消滅させる操作のため承認対象とする
// (is_disposal_approval_enabled)。stock_audits/stock_reclassificationsと同様、
// 1行=1回の廃棄実施(1ロケーション×1品目)のフラットな構造。品質区分は問わない
// (良品の期限切れ・過剰在庫の廃棄等も対象、破損品に限定しない)。
// targetTypeは入出庫と同じ"inventory_stock"を共有する(inventory-stock.adapter.ts参照)。
export const stockDisposals = sqliteTable("stock_disposals", {
  id: text("id").primaryKey(),
  itemId: text("item_id")
    .notNull()
    .references(() => items.id),
  warehouseId: text("warehouse_id").notNull(),
  locationId: text("location_id").notNull(),
  lotNumber: text("lot_number").notNull().default("NONE"),
  accountCode: text("account_code")
    .notNull()
    .references(() => accounts.code),
  qualityStatus: text("quality_status").notNull().default("NORMAL"),
  quantity: real("quantity").notNull(),
  status: text("status").notNull().default("UNAPPROVED"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  memo: text("memo"), // 廃棄理由
  createdBy: text("created_by").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

// Item6 Phase6-3-3: 返品(仕入先へ返品/得意先から返品の両方向、品質区分は問わない)。
// 在庫を増減させる操作のため承認対象とする(is_return_approval_enabled)。
// directionで方向を持つ以外はstock_disposalsと同型のフラット1行=1回の返品。
// targetTypeは入出庫と同じ"inventory_stock"を共有する(inventory-stock.adapter.ts参照)。
export const stockReturns = sqliteTable("stock_returns", {
  id: text("id").primaryKey(),
  itemId: text("item_id")
    .notNull()
    .references(() => items.id),
  warehouseId: text("warehouse_id").notNull(),
  locationId: text("location_id").notNull(),
  lotNumber: text("lot_number").notNull().default("NONE"),
  accountCode: text("account_code")
    .notNull()
    .references(() => accounts.code),
  qualityStatus: text("quality_status").notNull().default("NORMAL"),
  // "OUTBOUND" = 仕入先へ返品(自社在庫減少) / "INBOUND" = 得意先から返品(自社在庫増加)
  direction: text("direction").notNull(),
  quantity: real("quantity").notNull(),
  returnReason: text("return_reason"),
  returnDate: integer("return_date", { mode: "timestamp" }).notNull(),
  status: text("status").notNull().default("UNAPPROVED"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  memo: text("memo"),
  createdBy: text("created_by").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

// REQ-006: 倉庫間移動の伝票。実際の在庫の増減は、今の出庫(移動元)・入庫(移動先)で行い、この伝票がそれを束ねる。
// 状態: SHIPPING_PENDING=出庫の承認待ち、IN_TRANSIT=輸送中、PARTIALLY_RECEIVED=一部入庫、RECEIVED=入庫済み、
// CLOSED_WITH_DIFFERENCE=差異で完了、CANCELED=取消(出庫が取り下げられた)。輸送中の数量は、どちらの倉庫の在庫数にも含めない
export const stockTransfers = sqliteTable("stock_transfers", {
  id: text("id").primaryKey(),
  sourceWarehouseId: text("source_warehouse_id")
    .notNull()
    .references(() => warehouses.id),
  destinationWarehouseId: text("destination_warehouse_id")
    .notNull()
    .references(() => warehouses.id),
  shippedDate: integer("shipped_date", { mode: "timestamp" }).notNull(),
  status: text("status").notNull().default("SHIPPING_PENDING"),
  // 移動元の出庫(自社倉庫)。移動元が外部倉庫の場合は、出荷指示の実績の取込で作られた出庫
  shipmentId: text("shipment_id"),
  // 外部倉庫が絡む場合の指示書(移動元が外部倉庫なら出荷指示、移動先が外部倉庫なら入荷指示)
  shipmentInstructionId: text("shipment_instruction_id"),
  receiptInstructionId: text("receipt_instruction_id"),
  // 差異で完了した理由
  closedReason: text("closed_reason"),
  memo: text("memo"),
  ...withAuditColumns(),
});

// REQ-006: 倉庫間移動の明細。入庫済み数は、承認済みの入庫(item_receipt_items.stock_transfer_item_id)の合計で計算し直して保存する
export const stockTransferItems = sqliteTable("stock_transfer_items", {
  id: text("id").primaryKey(),
  transferId: text("transfer_id")
    .notNull()
    .references(() => stockTransfers.id, { onDelete: "cascade" }),
  itemId: text("item_id")
    .notNull()
    .references(() => items.id),
  lotNumber: text("lot_number").notNull().default("NONE"),
  accountCode: text("account_code").references(() => accounts.code),
  // 移動元のロケーション(外部倉庫から出す場合は、出荷指示の実績で決まるため空のことがある)
  sourceLocationId: text("source_location_id"),
  // 出庫数(移動する数量)
  quantity: real("quantity").notNull(),
  receivedQuantity: real("received_quantity").notNull().default(0),
  // 差異で完了した時の、届かなかった数量
  differenceQuantity: real("difference_quantity").notNull().default(0),
  sortOrder: integer("sort_order").notNull().default(0),
});

// REQ-011(2): 一時保管の台帳。品目マスタに無い物(発注・受注の直接入力の明細など)を、在庫(stocks)とは別に管理する。
// 在庫数・引当・棚卸・在庫評価・仕訳には含めない。数量は「確定」の動き(temporary_holding_movements)の合計
export const temporaryHoldings = sqliteTable("temporary_holdings", {
  id: text("id").primaryKey(),
  // OWN=自社品、CUSTODY=預り品(取引先から預かった物。取引先が必須)
  category: text("category").notNull(),
  itemName: text("item_name").notNull(),
  // 規格・メモ
  spec: text("spec"),
  // 確定した動きの合計(受入 + 調整 − 払出)。確定のたびに計算し直して保存する
  quantity: real("quantity").notNull().default(0),
  unitName: text("unit_name"),
  warehouseId: text("warehouse_id")
    .notNull()
    .references(() => warehouses.id),
  locationId: text("location_id"),
  // 元の伝票: PURCHASE_ORDER=発注(発注の直接入力の明細から受け入れた場合)。なしは null
  sourceType: text("source_type"),
  sourceId: text("source_id"),
  sourceItemId: text("source_item_id"),
  partnerId: text("partner_id").references(() => partners.id),
  receivedDate: integer("received_date", { mode: "timestamp" }).notNull(),
  plannedReleaseDate: integer("planned_release_date", { mode: "timestamp" }),
  // HOLDING=保管中、RELEASED=払出済(数量が0になった)、MOVED_TO_STOCK=在庫へ移行済(REQ-011(3))
  status: text("status").notNull().default("HOLDING"),
  ...withAuditColumns(),
});

// REQ-011(2): 一時保管の動き(受入・払出・調整の1件ずつ)。承認フローがあれば申請中から始まり、承認で確定する
export const temporaryHoldingMovements = sqliteTable("temporary_holding_movements", {
  id: text("id").primaryKey(),
  holdingId: text("holding_id")
    .notNull()
    .references(() => temporaryHoldings.id, { onDelete: "cascade" }),
  // RECEIVE=受入、RELEASE=払出、ADJUST=数量の調整
  movementType: text("movement_type").notNull(),
  // 台帳の数量の増減(受入は+、払出は−、調整は+か−)
  quantity: real("quantity").notNull(),
  movementDate: integer("movement_date", { mode: "timestamp" }).notNull(),
  memo: text("memo"),
  // 払出の相手の伝票: SALES_ORDER=受注(受注の直接入力の明細に紐づけて払い出した場合)。なしは null
  sourceType: text("source_type"),
  sourceId: text("source_id"),
  sourceItemId: text("source_item_id"),
  // PENDING=申請中、CONFIRMED=確定、REMANDED=差戻し。確定だけを台帳の数量に数える
  approvalStatus: text("approval_status").notNull().default("CONFIRMED"),
  ...withAuditColumns(),
});
