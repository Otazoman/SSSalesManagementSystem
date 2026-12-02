// ==========================================
// schema-biz-receiving-shipping.ts: 入荷・出荷・指示書・在庫の動きの記録の業務テーブル
// ==========================================

import {
  sqliteTable,
  text,
  integer,
  real,
  AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import { partners, items, accounts, warehouses } from "./schema-core";
import { approvalFlows } from "./schema-workflow";
import { salesOrders, salesOrderItems } from "./schema-biz-sales";
import { orders, orderItems } from "./schema-biz-purchase-orders";

export const itemReceiptHeaders = sqliteTable("item_receipt_headers", {
  id: text("id").primaryKey(),
  orderId: text("order_id").references(() => orders.id),
  // Item6 Phase6-4: 仕入先(取引先マスタ)。自社倉庫の入庫では任意項目、外部倉庫の入荷実績では
  // 対応する入荷指示ヘッダーからコピーされる。nullable(取引先未指定の入庫を引き続き許容する)
  partnerId: text("partner_id").references(() => partners.id),
  // Item6 Phase6-4: 消込用。この実績がどの入荷指示に基づくものかを示す(任意、1指示:N実績)
  receiptInstructionId: text("receipt_instruction_id").references(
    (): AnySQLiteColumn => itemReceiptInstructions.id,
  ),
  receivedDate: integer("received_date", { mode: "timestamp" }).notNull(),
  supplierInvoiceNumber: text("supplier_invoice_number"),
  // 新規要望(2026-09-23): 倉庫間移動の入庫側。仕入先(partnerId)の代わりに、移動元となる
  // 自社/外部倉庫を指定できる(排他。両方同時に設定することはservice層で禁止する)
  sourceWarehouseId: text("source_warehouse_id").references(() => warehouses.id),
  attachmentR2Path: text("attachment_r2_path"),
  status: text("status").notNull().default("UNAPPROVED"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  memo: text("memo"),
  createdBy: text("created_by").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const itemReceiptItems = sqliteTable("item_receipt_items", {
  id: text("id").primaryKey(),
  receiptHeaderId: text("receipt_header_id").references(
    () => itemReceiptHeaders.id,
  ),
  orderItemId: text("order_item_id").references(() => orderItems.id),
  // Item6: orderItemId経由(order_items.itemId)でしか商品を特定できなかったため、
  // 発注非依存の入庫(Item6の確定方針)に対応するため直接のitemId参照を追加した
  itemId: text("item_id")
    .notNull()
    .references(() => items.id),
  warehouseId: text("warehouse_id").notNull(),
  locationId: text("location_id").notNull(),
  lotNumber: text("lot_number").notNull().default("NONE"),
  receivedQuantity: real("received_quantity").notNull(),
  accountCode: text("account_code")
    .notNull()
    .references(() => accounts.code),
  inspectionStatus: text("inspection_status").notNull().default("PASSED"),
  inspectionMemo: text("inspection_memo"),
  actualProductPhotoR2Path: text("actual_product_photo_r2_path"),
  itemAttachmentR2Path: text("item_attachment_r2_path"),
  qrCodeKey: text("qr_code_key"),
  memo: text("memo"),
  // REQ-006: 倉庫間移動の入庫の場合、どの移動の明細に対する入庫か(分けて入庫した分の消し込みに使う)。FK は付けない(移動の表は後で定義するため)
  stockTransferItemId: text("stock_transfer_item_id"),
});

// 検収書発行: order_attachmentsと同型の複数バージョン管理テーブル(発注書と同じ方式)。
// item_receipt_headers.attachmentR2Path(単一列、仕入先請求書の添付用途)とは別枠で、
// PDF発行のたびに新しい行を追加する
export const itemReceiptAttachments = sqliteTable("item_receipt_attachments", {
  id: text("id").primaryKey(),
  receiptHeaderId: text("receipt_header_id")
    .notNull()
    .references(() => itemReceiptHeaders.id),
  receiptItemId: text("receipt_item_id").references(() => itemReceiptItems.id),
  fileName: text("file_name").notNull(),
  attachmentR2Path: text("attachment_r2_path"),
  fileType: text("file_type").notNull().default("OTHER"),
  uploadedById: text("uploaded_by_id").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  uploadedAt: integer("uploaded_at", { mode: "timestamp" }).notNull(),
  storageType: text("storage_type").notNull().default("R2"),
  externalUrl: text("external_url"),
});

export const stockTransactions = sqliteTable("stock_transactions", {
  id: text("id").primaryKey(),
  itemId: text("item_id").notNull(),
  warehouseId: text("warehouse_id").notNull(),
  locationId: text("location_id").notNull(),
  lotNumber: text("lot_number").notNull().default("NONE"),
  // Item6: 品質区分。"NORMAL" | "DAMAGED" | "QUARANTINE"。どの品質バケットに対する増減かを記録する
  qualityStatus: text("quality_status").notNull().default("NORMAL"),
  // 符号付き数量(増加=正、減少=負)。stocks.quantityとのクロスチェックに使う
  quantity: real("quantity").notNull(),
  type: text("type").notNull(), // 許容値はconstants/stock-transaction-types.tsで定義
  refId: text("ref_id"),
  qrCodeKey: text("qr_code_key"),
  memo: text("memo"),
  createdBy: text("created_by").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

// Item6: 出庫(item_receipt_headers/Itemsと対になる出庫版)
export const itemShipmentHeaders = sqliteTable("item_shipment_headers", {
  id: text("id").primaryKey(),
  // Item6 Phase6-4: 得意先(取引先マスタ)。設定時のみ出庫確定時に納品書・納品予定データを
  // 自動生成する(納品書発行のトリガー)。自社倉庫の出庫では任意項目、外部倉庫の出荷実績では
  // 対応する出荷指示ヘッダーからコピーされる。nullable
  partnerId: text("partner_id").references(() => partners.id),
  // Item6 Phase6-4: 消込用。この実績がどの出荷指示に基づくものかを示す(任意、1指示:N実績)。
  // 指示なしの単独実績登録(外部倉庫からの先方都合の実績報告等)も許容するためnullable
  shipmentInstructionId: text("shipment_instruction_id").references(
    (): AnySQLiteColumn => itemShipmentInstructions.id,
  ),
  // Item7: この出庫がどの受注に基づくものかを示す(任意)。受注に紐づく場合、明細側の
  // salesOrderItemId(itemShipmentItems)と合わせて消込・納品書への単価金額転記に使う
  salesOrderId: text("sales_order_id").references(() => salesOrders.id),
  // 新規要望(2026-09-23): 倉庫間移動の出庫側。得意先(partnerId)の代わりに、移動先となる
  // 自社/外部倉庫を指定できる(排他。両方同時に設定することはservice層で禁止する)
  destinationWarehouseId: text("destination_warehouse_id").references(() => warehouses.id),
  shippedDate: integer("shipped_date", { mode: "timestamp" }).notNull(),
  status: text("status").notNull().default("UNAPPROVED"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  memo: text("memo"),
  // Item6 Phase6-4: 自動生成された納品書PDFのR2キー(DELIVERY_NOTES_BUCKET、旧: SYSTEM_BUCKET)。partnerId設定済みの
  // 出庫が確定(APPROVED)したタイミングで自動生成される。null=未生成(partnerId未設定等)
  deliveryNoteR2Path: text("delivery_note_r2_path"),
  // REQ-005: 直送完了で作った出庫の場合、対になる入庫(直送用の倉庫への入庫)。入庫の承認確定・差戻し・取下げに
  // この出庫も合わせる(出庫だけで承認・再提出はしない)。null=通常の出庫
  directReceiptHeaderId: text("direct_receipt_header_id").references(
    (): AnySQLiteColumn => itemReceiptHeaders.id,
  ),
  createdBy: text("created_by").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const itemShipmentItems = sqliteTable("item_shipment_items", {
  id: text("id").primaryKey(),
  shipmentHeaderId: text("shipment_header_id").references(
    () => itemShipmentHeaders.id,
  ),
  itemId: text("item_id")
    .notNull()
    .references(() => items.id),
  // Item7: この明細がどの受注明細を消込対象とするか(任意)。同一商品を複数行・異なる単価で
  // 持ちうる受注明細を(itemId, lotNumber)だけでは一意に特定できないため、直接FKで紐付ける
  salesOrderItemId: text("sales_order_item_id").references(
    (): AnySQLiteColumn => salesOrderItems.id,
  ),
  warehouseId: text("warehouse_id").notNull(),
  locationId: text("location_id").notNull(),
  lotNumber: text("lot_number").notNull().default("NONE"),
  qualityStatus: text("quality_status").notNull().default("NORMAL"),
  shippedQuantity: real("shipped_quantity").notNull(),
  accountCode: text("account_code")
    .notNull()
    .references(() => accounts.code),
  qrCodeKey: text("qr_code_key"),
  memo: text("memo"),
});

// Item6 Phase6-4: 出荷指示(外部倉庫向け)。承認確定しても在庫は動かさず、ステータスを
// APPROVED(発行済み)にするのみ(在庫反映は実績側=item_shipment_headersが担う)。
// 1指示:N実績(分納対応)のため、実績側(item_shipment_headers.shipmentInstructionId)に
// 指示IDを持たせる設計とし、こちら側には実績IDを持たない
export const itemShipmentInstructions = sqliteTable("item_shipment_instructions", {
  id: text("id").primaryKey(),
  partnerId: text("partner_id")
    .notNull()
    .references(() => partners.id), // 得意先
  warehouseId: text("warehouse_id").notNull(), // EXTERNAL倉庫想定(業務チェックはservice層)
  instructedShipDate: integer("instructed_ship_date", { mode: "timestamp" }).notNull(),
  // UNAPPROVED -> APPROVED(発行済み) -> PARTIALLY_FULFILLED -> FULFILLED、他REMANDED/CANCELED
  status: text("status").notNull().default("UNAPPROVED"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  instructionDocumentR2Path: text("instruction_document_r2_path"), // 発行済みPDFのR2キー(SYSTEM_BUCKET)
  // Item7: この出荷指示がどの受注に基づくものかを示す(任意)
  salesOrderId: text("sales_order_id").references(() => salesOrders.id),
  memo: text("memo"),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const itemShipmentInstructionItems = sqliteTable("item_shipment_instruction_items", {
  id: text("id").primaryKey(),
  instructionHeaderId: text("instruction_header_id").references(
    () => itemShipmentInstructions.id,
  ),
  itemId: text("item_id")
    .notNull()
    .references(() => items.id),
  // Item7: この明細がどの受注明細を消込対象とするか(任意)。itemShipmentItemsと同じ理由でFK直接紐付け
  salesOrderItemId: text("sales_order_item_id").references(
    (): AnySQLiteColumn => salesOrderItems.id,
  ),
  // 外部倉庫の内部ロケーション体系は自社のlocationsマスタと無関係のためlocationIdは持たない
  lotNumber: text("lot_number").notNull().default("NONE"),
  instructedQuantity: real("instructed_quantity").notNull(),
  accountCode: text("account_code")
    .notNull()
    .references(() => accounts.code),
  memo: text("memo"),
});

// Item6 Phase6-4: 入荷指示(外部倉庫向け)。出荷指示と対称構造(partnerIdは仕入先)
export const itemReceiptInstructions = sqliteTable("item_receipt_instructions", {
  id: text("id").primaryKey(),
  partnerId: text("partner_id")
    .notNull()
    .references(() => partners.id), // 仕入先
  warehouseId: text("warehouse_id").notNull(),
  instructedReceiveDate: integer("instructed_receive_date", { mode: "timestamp" }).notNull(),
  status: text("status").notNull().default("UNAPPROVED"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  instructionDocumentR2Path: text("instruction_document_r2_path"),
  memo: text("memo"),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  // BUG-071: 「発注から選ぶ」で作った入荷指示の元の発注(任意)。入庫へ引き継ぎ、発注の入荷済数量に数える
  orderId: text("order_id").references(() => orders.id),
});

export const itemReceiptInstructionItems = sqliteTable("item_receipt_instruction_items", {
  id: text("id").primaryKey(),
  instructionHeaderId: text("instruction_header_id").references(
    () => itemReceiptInstructions.id,
  ),
  itemId: text("item_id")
    .notNull()
    .references(() => items.id),
  lotNumber: text("lot_number").notNull().default("NONE"),
  instructedQuantity: real("instructed_quantity").notNull(),
  accountCode: text("account_code")
    .notNull()
    .references(() => accounts.code),
  memo: text("memo"),
  // BUG-071: 元の発注明細(任意)。この明細から入庫した明細に引き継ぐ
  orderItemId: text("order_item_id").references(() => orderItems.id),
});

// Item6 Phase6-4: 出荷指示書PDF(quote_attachmentsと同型、専用R2バケットSHIPMENT_INSTRUCTIONS_BUCKET+
// 専用attachmentsテーブルの構成を踏襲。OTPダウンロード配布に使う)
export const shipmentInstructionAttachments = sqliteTable("shipment_instruction_attachments", {
  id: text("id").primaryKey(),
  instructionId: text("instruction_id")
    .notNull()
    .references(() => itemShipmentInstructions.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  storageType: text("storage_type").notNull().default("R2"),
  attachmentR2Path: text("attachment_r2_path"),
  fileType: text("file_type").notNull().default("PDF"),
  uploadedById: text("uploaded_by_id").notNull(),
  uploadedAt: integer("uploaded_at", { mode: "timestamp" }).notNull(),
});

// Item6 Phase6-4: 入荷指示書PDF(shipmentInstructionAttachmentsと対称)
export const receiptInstructionAttachments = sqliteTable("receipt_instruction_attachments", {
  id: text("id").primaryKey(),
  instructionId: text("instruction_id")
    .notNull()
    .references(() => itemReceiptInstructions.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  storageType: text("storage_type").notNull().default("R2"),
  attachmentR2Path: text("attachment_r2_path"),
  fileType: text("file_type").notNull().default("PDF"),
  uploadedById: text("uploaded_by_id").notNull(),
  uploadedAt: integer("uploaded_at", { mode: "timestamp" }).notNull(),
});
