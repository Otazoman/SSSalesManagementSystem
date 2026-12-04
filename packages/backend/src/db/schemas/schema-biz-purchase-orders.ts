// ==========================================
// schema-biz-purchase-orders.ts: 発注の業務テーブル
// ==========================================

import {
  sqliteTable,
  text,
  integer,
  real,
  index,
} from "drizzle-orm/sqlite-core";
import { partners, accounts, taxCategories, projects, warehouses, businessLocations } from "./schema-core";
import { approvalFlows } from "./schema-workflow";
import { withAuditColumns } from "./schema-helpers";
import { salesOrders, salesOrderItems } from "./schema-biz-sales";
import { purchaseRequests, purchaseRequestItems } from "./schema-biz-purchase-requests";

// ==========================================
// 4. 発注・受入・在庫変動系
// ==========================================
export const orders = sqliteTable("orders", {
  id: text("id").primaryKey(),
  requestId: text("request_id").references(() => purchaseRequests.id),
  partnerId: text("partner_id").references(() => partners.id), // customer_id -> partner_id に変更
  orderDate: integer("order_date", { mode: "timestamp" }).notNull(),
  orderType: text("order_type").notNull().default("REGULAR"),
  status: text("status").notNull().default("DRAFT"),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  memo: text("memo"),
  // 前払の最小対応。支払完了を先に記録してから納品を待つ運用のためのマーカーのみ
  // (本格的な支払管理・仕訳連携は別途対応)
  paidAt: integer("paid_at", { mode: "timestamp" }),
  isPaid: integer("is_paid", { mode: "boolean" }).notNull().default(false),
  // 取引区分(NORMAL=通常、ADVANCE=前払)。購買申請の購買区分が前払なら、発注は前払を引き継ぐ
  transactionType: text("transaction_type").notNull().default("NORMAL"),
  // sales_orders/purchase_requestsと同じ項目整合
  title: text("title"),
  totalAmount: integer("total_amount").notNull().default(0),
  taxAmount: integer("tax_amount").notNull().default(0),
  // J-2-e(2026-09-13ユーザー確認済み): 勘定科目欄を廃止しプロジェクトに置き換えた(purchase_requestsと同じ理由)
  projectId: text("project_id").references(() => projects.id),
  // 見積のsalesPersonEmployeeNumber/inputPersonEmployeeNumberと同じ2担当者分離。
  // 購買申請の申請者/入力者はそのまま引き継がず、発注固有の担当者として新規に持たせる(ユーザー確認済み)
  purchasePersonEmployeeNumber: text("purchase_person_employee_number"),
  inputPersonEmployeeNumber: text("input_person_employee_number"),
  // 発注書PDF印字用(quotesのCompanyAndTermsFieldsと同型)
  companyName: text("company_name"),
  companyDepartment: text("company_department"),
  companyAddress: text("company_address"),
  companyTel: text("company_tel"),
  companyFax: text("company_fax"),
  deliveryDate: text("delivery_date"),
  deliveryPlace: text("delivery_place"),
  // 納品場所の所在地。deliveryPlace は「納品場所名」として使う。今ある発注は空のまま
  deliveryPlaceAddress: text("delivery_place_address"),
  // 新規要望(2026-09-23): 発注の納品場所を「拠点用」「倉庫用」の2つの独立した選択欄から選べる
  // ようにする(あわせて上のdeliveryPlace自由入力も引き続き使える)。選択時はdeliveryPlaceへ
  // 名称をコピーする方式(表示上の実体は従来どおりdeliveryPlace1本のまま、FK列は選択状態の
  // 保持・再表示用)。どちらか一方のみ選択される想定だが、DB制約としては両方nullable・排他制御なし
  deliveryLocationId: text("delivery_location_id").references(
    () => businessLocations.id,
  ),
  deliveryWarehouseId: text("delivery_warehouse_id").references(
    () => warehouses.id,
  ),
  // 直送(仕入先から得意先へ直接納品)の発注か、と直送元の受注(1つの受注から作る時だけ直送にできる)。
  // 直送先は deliveryPlace に「直送: 得意先名 受注の納品先」として入れる
  isDirectShipment: integer("is_direct_shipment", { mode: "boolean" }).notNull().default(false),
  directSalesOrderId: text("direct_sales_order_id").references(() => salesOrders.id),
  paymentTerms: text("payment_terms"),
  // 発行済み発注書PDFのR2キー(sales_orders.orderAcknowledgmentR2Pathと同型)
  orderDocumentR2Path: text("order_document_r2_path"),
  ...withAuditColumns(),
},
  (table) => [
    index("orders_status_date_idx").on(table.status, table.orderDate),
  ],
);

export const orderItems = sqliteTable("order_items", {
  id: text("id").primaryKey(),
  orderId: text("order_id").references(() => orders.id),
  purchaseRequestItemId: text("purchase_request_item_id").references(
    () => purchaseRequestItems.id,
  ),
  // purchase_request_itemsと同じ理由(手入力対応)でitemsマスタへのFK参照を撤廃
  itemId: text("item_id"),
  quantity: real("quantity").notNull(),
  unitPrice: integer("unit_price").notNull(),
  memo: text("memo"),
  // purchaseRequestItemId経由では辿れないケース(承認OFF時、購買申請を経由せず
  // 発注が直接受注に紐付けて起票される場合)のために、発注明細側にも独立して持たせる
  salesOrderItemId: text("sales_order_item_id").references(() => salesOrderItems.id),
  // sales_order_itemsと同じマスタ選択/手入力両対応+単位/税区分/並べ替え
  itemName: text("item_name"),
  inputType: text("input_type"),
  unitCode: text("unit_code"),
  taxCategoryCode: text("tax_category_code").references(() => taxCategories.code),
  // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
  accountCode: text("account_code").references(() => accounts.code),
  sortOrder: integer("sort_order").notNull().default(0),
  // 新規要望(2026-10-18): 明細行ごとの希望納期・回答納期(YYYY-MM-DD)。ヘッダーのdeliveryDate
  // (帳票印字用の自由文言)とは別概念。承認済みでも変更申請なしで更新できる(専用API)。
  // 受注に紐づく明細は、回答納期を受注明細の納期(sales_order_items.delivery_date)へ反映できる
  requestedDeliveryDate: text("requested_delivery_date"),
  answeredDeliveryDate: text("answered_delivery_date"),
},
  (table) => [
    index("order_items_order_idx").on(table.orderId),
  ],
);

export const orderAttachments = sqliteTable("order_attachments", {
  id: text("id").primaryKey(),
  orderId: text("order_id")
    .notNull()
    .references(() => orders.id),
  orderItemId: text("order_item_id").references(() => orderItems.id),
  fileName: text("file_name").notNull(),
  // storageType="R2"以外(共有リンク)ではR2パスを持たないためnullable化
  attachmentR2Path: text("attachment_r2_path"),
  fileType: text("file_type").notNull().default("OTHER"),
  uploadedById: text("uploaded_by_id").notNull(), // employeeNumberを保存(FK制約は意図的に外している)
  uploadedAt: integer("uploaded_at", { mode: "timestamp" }).notNull(),
  // quote_attachments/purchase_request_attachmentsと同じR2/共有リンク両対応
  storageType: text("storage_type").notNull().default("R2"),
  externalUrl: text("external_url"),
});
