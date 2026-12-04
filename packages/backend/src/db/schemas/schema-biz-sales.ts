// ==========================================
// schema-biz-sales.ts: 販売の業務テーブル(見積・受注・売上)
// ==========================================

import {
  sqliteTable,
  text,
  integer,
  real,
  index,
} from "drizzle-orm/sqlite-core";
import { partners, accounts, taxCategories, projects, partnerDeliveryDestinations } from "./schema-core";
import { approvalFlows } from "./schema-workflow";
import { withAuditColumns } from "./schema-helpers";

// ==========================================
// 4. 業務トランザクション & 申請履歴系
// ==========================================

// ==========================================
// 1. 見積ヘッダーテーブル
// ==========================================
export const quotes = sqliteTable("quotes", {
  id: text("id").primaryKey(),
  title: text("title"),
  partnerId: text("partner_id") // customer_id -> partner_id に変更
    .notNull()
    .references(() => partners.id),
  quoteDate: integer("quote_date", { mode: "timestamp" }).notNull(),
  validUntil: integer("valid_until", { mode: "timestamp" }),
  status: text("status").notNull().default("DRAFT"),
  // 失注。status が LOST(失注)の時の失注日(YYYY-MM-DD)と失注理由。失注の取消で空に戻す
  lostDate: text("lost_date"),
  lostReason: text("lost_reason"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  totalAmount: integer("total_amount").notNull().default(0),
  taxAmount: integer("tax_amount").notNull().default(0),
  memo: text("memo"),
  terms: text("terms"),
  companyName: text("company_name"),
  companyDepartment: text("company_department"),
  companyAddress: text("company_address"),
  companyTel: text("company_tel"),
  companyFax: text("company_fax"),
  deliveryDate: text("delivery_date"),
  deliveryPlace: text("delivery_place"),
  paymentTerms: text("payment_terms"),
  // 見積の自社担当者(営業担当)。監査用のupdatedBy(直近更新者のemployeeNumber、
  // 全社統一方針)とは別概念のため専用列を新設(以前はupdatedByを兼用しており、
  // 他ユーザーが編集するたびに担当者が意図せず書き換わる不具合があった)。FK制約は他の
  // employeeNumber列と同様に付けない。
  salesPersonEmployeeNumber: text("sales_person_employee_number"),
  // 営業担当(salesPersonEmployeeNumber)とは別概念の
  // 「実際にこの伝票を入力する担当者」。sales_ordersの同名列と同じ設計
  inputPersonEmployeeNumber: text("input_person_employee_number"),
  // 追加要望(2026-09-16ユーザー確認済み): 購買申請/発注と同じくプロジェクト単位の集計・
  // 引き継ぎができるようにする。受注作成時にそのまま引き継ぎ、売上計上まで伝播させる
  projectId: text("project_id").references(() => projects.id),
  ...withAuditColumns(),
});

export const quoteItems = sqliteTable("quote_items", {
  id: text("id").primaryKey(),
  quoteId: text("quote_id")
    .notNull()
    .references(() => quotes.id, { onDelete: "cascade" }),
  itemId: text("item_id"),
  itemName: text("item_name"),
  // 明細行がitemsマスタから選択されたもの(MASTER)か直接入力(DIRECT)かを保存する。
  // 以前は保存せずitemIdの文字列プレフィックス("PROD"始まり)で推測しており、実際の商品コード
  // 体系と合わないため常にDIRECT扱いになる不具合があった
  inputType: text("input_type"),
  quantity: real("quantity").notNull(),
  unitPrice: integer("unit_price").notNull(),
  costPrice: integer("cost_price"),
  amount: integer("amount").notNull(),
  // 単位はitemsマスタ(units)のコードをそのまま文字列で保持する(整合性チェックは行わない、参照目的のみ)
  unitCode: text("unit_code"),
  taxCategoryCode: text("tax_category_code").references(() => taxCategories.code),
  sortOrder: integer("sort_order").notNull().default(0),
  memo: text("memo"),
});

export const quoteAttachments = sqliteTable("quote_attachments", {
  id: text("id").primaryKey(),
  quoteId: text("quote_id")
    .notNull()
    .references(() => quotes.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  storageType: text("storage_type").notNull().default("R2"),
  attachmentR2Path: text("attachment_r2_path"),
  externalUrl: text("external_url"),
  fileType: text("file_type").notNull().default("OTHER"),
  uploadedById: text("uploaded_by_id").notNull(), // employeeNumberを保存(FK制約は意図的に外している)
  uploadedAt: integer("uploaded_at", { mode: "timestamp" }).notNull(),
});

export const quoteHistoryLogs = sqliteTable("quote_history_logs", {
  id: text("id").primaryKey(),
  quoteId: text("quote_id")
    .notNull()
    .references(() => quotes.id, { onDelete: "cascade" }),
  version: integer("version").notNull().default(1),
  action: text("action").notNull(),
  snapshotData: text("snapshot_data").notNull(),
  changedById: text("changed_by_id").notNull(), // employeeNumberを保存(FK制約は意図的に外している)
  changedAt: integer("changed_at", { mode: "timestamp" }).notNull(),
  comment: text("comment"),
});

// ==========================================
// 1b. 受注ヘッダーテーブル
// ==========================================
// 見積を起点とするが、伝票分割はスナップショット方式(数量消込は行わない)。
// sourceQuoteIdは「どの見積由来か」の記録のみで、同じ見積から複数受注を起票することを妨げない
export const salesOrders = sqliteTable("sales_orders", {
  id: text("id").primaryKey(),
  title: text("title"),
  partnerId: text("partner_id")
    .notNull()
    .references(() => partners.id),
  sourceQuoteId: text("source_quote_id").references(() => quotes.id),
  orderDate: integer("order_date", { mode: "timestamp" }).notNull(),
  status: text("status").notNull().default("DRAFT"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  totalAmount: integer("total_amount").notNull().default(0),
  taxAmount: integer("tax_amount").notNull().default(0),
  memo: text("memo"),
  terms: text("terms"),
  companyName: text("company_name"),
  companyDepartment: text("company_department"),
  companyAddress: text("company_address"),
  companyTel: text("company_tel"),
  companyFax: text("company_fax"),
  deliveryDate: text("delivery_date"),
  deliveryPlace: text("delivery_place"),
  // 新規要望(2026-09-23): 取引先ごとの複数納品先(partner_delivery_destinations)からの選択
  // (あわせて上のdeliveryPlace自由入力も引き続き使える。選択時は名称をコピーする方式)
  deliveryDestinationId: text("delivery_destination_id").references(
    () => partnerDeliveryDestinations.id,
  ),
  paymentTerms: text("payment_terms"),
  salesPersonEmployeeNumber: text("sales_person_employee_number"),
  // 営業担当(salesPersonEmployeeNumber、見積から引き継ぐ)とは別概念の
  // 「実際にこの伝票を入力する担当者」。手動選択可能な列で、新規作成時はログインユーザーを
  // 初期値とするが、見積からの受注作成時は営業担当と違いここへは引き継がない(要件により明確に区別)
  inputPersonEmployeeNumber: text("input_person_employee_number"),
  // 発行済み注文請書PDFのR2キー(SALES_ORDERS_BUCKET。分離前の既存分はQUATES_BUCKET、orders/プレフィックス)
  orderAcknowledgmentR2Path: text("order_acknowledgment_r2_path"),
  // 出荷指示/出庫との消込により算出される出荷進捗。承認ワークフローの
  // statusとは別概念(NOT_SHIPPED/PARTIALLY_SHIPPED/SHIPPED)。明細ごとの出荷済数量は
  // 都度集計するため列を持たないが、一覧表示・検索用にヘッダー側はこの列で可視化する
  shipmentStatus: text("shipment_status").notNull().default("NOT_SHIPPED"),
  // 前受の最小対応。発注のisPaid/paidAt(前払)と対称の設計で、入金完了を先に記録してから
  // 出荷・売上計上を待つ運用のマーカー。仕訳転記(前受金/売上への充当)の起点になる
  prepaidAt: integer("prepaid_at", { mode: "timestamp" }),
  isPrepaid: integer("is_prepaid", { mode: "boolean" }).notNull().default(false),
  // 取引区分(NORMAL=通常、ADVANCE=前受)。前受の受注は、前受請求書を出し、入金消込の完了で前受済みにする
  transactionType: text("transaction_type").notNull().default("NORMAL"),
  // 追加要望(2026-09-16ユーザー確認済み): 見積からそのまま引き継ぎ、売上計上まで伝播させる
  projectId: text("project_id").references(() => projects.id),
  ...withAuditColumns(),
},
  (table) => [
    index("sales_orders_status_date_idx").on(table.status, table.orderDate),
  ],
);

export const salesOrderItems = sqliteTable("sales_order_items", {
  id: text("id").primaryKey(),
  salesOrderId: text("sales_order_id")
    .notNull()
    .references(() => salesOrders.id, { onDelete: "cascade" }),
  // どの見積明細に由来するかの表示用トレーサビリティ。消込判定には使わない
  sourceQuoteItemId: text("source_quote_item_id").references(() => quoteItems.id),
  itemId: text("item_id"),
  itemName: text("item_name"),
  inputType: text("input_type"),
  quantity: real("quantity").notNull(),
  unitPrice: integer("unit_price").notNull(),
  costPrice: integer("cost_price"),
  amount: integer("amount").notNull(),
  unitCode: text("unit_code"),
  taxCategoryCode: text("tax_category_code").references(() => taxCategories.code),
  // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
  accountCode: text("account_code").references(() => accounts.code),
  sortOrder: integer("sort_order").notNull().default(0),
  memo: text("memo"),
  // 受注フォームでユーザーが指定した倉庫×数量の内訳リクエスト(JSON配列、
  // 例: [{"warehouseId":"WH-1","quantity":6}])。未指定(null)なら引当実行時に自動でFIFO割当する
  warehouseAllocationRequest: text("warehouse_allocation_request"),
  // 倉庫単位の引当で確保しきれなかった残数量(バックオーダー)。承認自体は
  // ブロックしない(与信警告と同じ非ブロッキング方針)。解消は在庫一覧/受注画面からの手動再引当のみ
  backorderedQuantity: real("backordered_quantity").notNull().default(0),
  // 新規要望(2026-10-18): 明細行ごとの納期(YYYY-MM-DD)。在庫が無く納期回答する場合の納期管理用。
  // ヘッダーのdeliveryDate(帳票印字用の自由文言)とは別概念。紐づく発注の回答納期から反映できる
  deliveryDate: text("delivery_date"),
},
  (table) => [
    index("sales_order_items_order_idx").on(table.salesOrderId),
  ],
);

// 受注明細×倉庫の引当実績ledger(トレーサビリティ用)。
// warehouseStockReservations(schema-core.ts)が原子的な排他制御用の高速カウンタを担い、
// こちらは「どの受注のどの明細がどの倉庫からいくら引き当てたか」を保持する(stocks:stockTransactions
// と同じ「カウンタ+ledger」の関係)
export const salesOrderItemReservations = sqliteTable("sales_order_item_reservations", {
  id: text("id").primaryKey(),
  salesOrderItemId: text("sales_order_item_id")
    .notNull()
    .references(() => salesOrderItems.id, { onDelete: "cascade" }),
  warehouseId: text("warehouse_id").notNull(),
  reservedQuantity: real("reserved_quantity").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const salesOrderAttachments = sqliteTable("sales_order_attachments", {
  id: text("id").primaryKey(),
  salesOrderId: text("sales_order_id")
    .notNull()
    .references(() => salesOrders.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  storageType: text("storage_type").notNull().default("R2"),
  attachmentR2Path: text("attachment_r2_path"),
  externalUrl: text("external_url"),
  fileType: text("file_type").notNull().default("OTHER"),
  uploadedById: text("uploaded_by_id").notNull(),
  uploadedAt: integer("uploaded_at", { mode: "timestamp" }).notNull(),
});

export const salesOrderHistoryLogs = sqliteTable("sales_order_history_logs", {
  id: text("id").primaryKey(),
  salesOrderId: text("sales_order_id")
    .notNull()
    .references(() => salesOrders.id, { onDelete: "cascade" }),
  version: integer("version").notNull().default(1),
  action: text("action").notNull(),
  snapshotData: text("snapshot_data").notNull(),
  changedById: text("changed_by_id").notNull(),
  changedAt: integer("changed_at", { mode: "timestamp" }).notNull(),
  comment: text("comment"),
});

// ==========================================
// 1c. 売上ヘッダーテーブル
// ==========================================
// quotes/salesOrdersと同じ構造・承認フロー・仕訳連動パターンを踏襲する。
// salesOrderIdはnullable(受注に依存しない単独売上を許可)。受注/受注明細に紐付く場合も
// スナップショット方式(数量消込はsalesInvoiceItems.sourceOrderItemIdからの都度集計)。
// documentType!=SALEの場合(返品/値引/赤伝)はoriginalInvoiceIdで対象売上を指す(FK制約は
// 意図的に外している。実際にDELETE運用があるquotes/salesOrdersと異なり売上はAPPROVED後の
// 修正を新規伝票の起票で表現するため、自己参照FKの複雑さを避ける)
export const salesInvoices = sqliteTable("sales_invoices", {
  id: text("id").primaryKey(),
  title: text("title"),
  partnerId: text("partner_id")
    .notNull()
    .references(() => partners.id),
  salesOrderId: text("sales_order_id").references(() => salesOrders.id),
  invoiceDate: integer("invoice_date", { mode: "timestamp" }).notNull(),
  status: text("status").notNull().default("DRAFT"),
  // SALE=通常売上、RETURN=返品、DISCOUNT=値引、CORRECTION=赤伝(訂正)
  documentType: text("document_type").notNull().default("SALE"),
  // documentType!=SALEの場合に対象とする元売上伝票のid(参照目的のみ、FK制約なし)
  originalInvoiceId: text("original_invoice_id"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  totalAmount: integer("total_amount").notNull().default(0),
  taxAmount: integer("tax_amount").notNull().default(0),
  memo: text("memo"),
  companyName: text("company_name"),
  companyDepartment: text("company_department"),
  companyAddress: text("company_address"),
  companyTel: text("company_tel"),
  companyFax: text("company_fax"),
  paymentTerms: text("payment_terms"),
  salesPersonEmployeeNumber: text("sales_person_employee_number"),
  inputPersonEmployeeNumber: text("input_person_employee_number"),
  // 請求管理からの消込状況。売上計上と請求発行は別工程のため独立して持つ
  billingStatus: text("billing_status").notNull().default("UNBILLED"),
  // 追加要望(2026-09-16ユーザー確認済み): 受注からそのまま引き継ぐ。受注に依存しない単独売上の
  // 場合は手動選択できるようにする
  projectId: text("project_id").references(() => projects.id),
  ...withAuditColumns(),
},
  (table) => [
    index("sales_invoices_status_date_idx").on(table.status, table.invoiceDate),
  ],
);

export const salesInvoiceItems = sqliteTable("sales_invoice_items", {
  id: text("id").primaryKey(),
  salesInvoiceId: text("sales_invoice_id")
    .notNull()
    .references(() => salesInvoices.id, { onDelete: "cascade" }),
  // 受注単位/受注明細単位どちらでも売上を起こせるようにするための参照列。
  // 受注明細に紐付く場合、残数量チェック(is_sales_invoice_requires_shipment設定により
  // 受注数量 or 出荷済数量のどちらを基準にするか切替)に使う。単独売上の場合はnull
  sourceOrderItemId: text("source_order_item_id").references(() => salesOrderItems.id),
  itemId: text("item_id"),
  itemName: text("item_name"),
  inputType: text("input_type"),
  quantity: real("quantity").notNull(),
  unitPrice: integer("unit_price").notNull(),
  costPrice: integer("cost_price"),
  amount: integer("amount").notNull(),
  unitCode: text("unit_code"),
  taxCategoryCode: text("tax_category_code").references(() => taxCategories.code),
  // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
  accountCode: text("account_code").references(() => accounts.code),
  sortOrder: integer("sort_order").notNull().default(0),
  memo: text("memo"),
},
  (table) => [
    index("sales_invoice_items_invoice_idx").on(table.salesInvoiceId),
    index("sales_invoice_items_item_idx").on(table.itemId),
  ],
);

export const salesInvoiceAttachments = sqliteTable("sales_invoice_attachments", {
  id: text("id").primaryKey(),
  salesInvoiceId: text("sales_invoice_id")
    .notNull()
    .references(() => salesInvoices.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  storageType: text("storage_type").notNull().default("R2"),
  attachmentR2Path: text("attachment_r2_path"),
  externalUrl: text("external_url"),
  fileType: text("file_type").notNull().default("OTHER"),
  uploadedById: text("uploaded_by_id").notNull(),
  uploadedAt: integer("uploaded_at", { mode: "timestamp" }).notNull(),
});

export const salesInvoiceHistoryLogs = sqliteTable("sales_invoice_history_logs", {
  id: text("id").primaryKey(),
  salesInvoiceId: text("sales_invoice_id")
    .notNull()
    .references(() => salesInvoices.id, { onDelete: "cascade" }),
  version: integer("version").notNull().default(1),
  action: text("action").notNull(),
  snapshotData: text("snapshot_data").notNull(),
  changedById: text("changed_by_id").notNull(),
  changedAt: integer("changed_at", { mode: "timestamp" }).notNull(),
  comment: text("comment"),
});
