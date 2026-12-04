// ==========================================
// schema-biz-purchase-recognitions.ts: 仕入の業務テーブル
// ==========================================

import {
  sqliteTable,
  text,
  integer,
  real,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { partners, accounts, taxCategories, projects } from "./schema-core";
import { approvalFlows } from "./schema-workflow";
import { withAuditColumns } from "./schema-helpers";
import { orders, orderItems } from "./schema-biz-purchase-orders";
import { itemReceiptHeaders } from "./schema-biz-receiving-shipping";

// ==========================================
// 1d. 仕入(購買計上)ヘッダーテーブル
// ==========================================
// sales_invoicesと完全に対称な構造。orderIdはnullable(発注に依存しない
// 単独仕入を許可)。発注/発注明細に紐付く場合もスナップショット方式(数量消込は
// purchaseRecognitionItems.sourceOrderItemIdからの都度集計)。
// documentType!=PURCHASEの場合(返品/値引/赤伝)はoriginalRecognitionIdで対象仕入を指す
// (FK制約は意図的に外している。sales_invoicesと同じ理由)
export const purchaseRecognitions = sqliteTable("purchase_recognitions", {
  id: text("id").primaryKey(),
  title: text("title"),
  partnerId: text("partner_id")
    .notNull()
    .references(() => partners.id),
  orderId: text("order_id").references(() => orders.id),
  recognitionDate: integer("recognition_date", { mode: "timestamp" }).notNull(),
  status: text("status").notNull().default("DRAFT"),
  // PURCHASE=通常仕入、RETURN=返品、DISCOUNT=値引、CORRECTION=赤伝(訂正)
  documentType: text("document_type").notNull().default("PURCHASE"),
  // documentType!=PURCHASEの場合に対象とする元仕入伝票のid(参照目的のみ、FK制約なし)
  originalRecognitionId: text("original_recognition_id"),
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
  purchasePersonEmployeeNumber: text("purchase_person_employee_number"),
  inputPersonEmployeeNumber: text("input_person_employee_number"),
  // 支払管理からの消込状況。仕入計上と支払実行は別工程のため独立して持つ
  paymentStatus: text("payment_status").notNull().default("UNPAID"),
  // 追加要望(2026-09-16ユーザー確認済み): 発注からそのまま引き継ぐ。発注に依存しない単独仕入の
  // 場合は手動選択できるようにする
  projectId: text("project_id").references(() => projects.id),
  ...withAuditColumns(),
},
  (table) => [
    index("purchase_recognitions_status_date_idx").on(table.status, table.recognitionDate),
  ],
);

export const purchaseRecognitionItems = sqliteTable("purchase_recognition_items", {
  id: text("id").primaryKey(),
  purchaseRecognitionId: text("purchase_recognition_id")
    .notNull()
    .references(() => purchaseRecognitions.id, { onDelete: "cascade" }),
  // 発注単位/発注明細単位どちらでも仕入を起こせるようにするための参照列。
  // 発注明細に紐付く場合、残数量チェック(is_purchase_recognition_requires_receipt設定により
  // 発注数量 or 入荷済数量のどちらを基準にするか切替)に使う。単独仕入の場合はnull
  sourceOrderItemId: text("source_order_item_id").references(() => orderItems.id),
  itemId: text("item_id"),
  itemName: text("item_name"),
  inputType: text("input_type"),
  quantity: real("quantity").notNull(),
  unitPrice: integer("unit_price").notNull(),
  amount: integer("amount").notNull(),
  unitCode: text("unit_code"),
  taxCategoryCode: text("tax_category_code").references(() => taxCategories.code),
  // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
  accountCode: text("account_code").references(() => accounts.code),
  sortOrder: integer("sort_order").notNull().default(0),
  memo: text("memo"),
},
  (table) => [
    index("purchase_recognition_items_recognition_idx").on(table.purchaseRecognitionId),
    index("purchase_recognition_items_item_idx").on(table.itemId),
  ],
);

export const purchaseRecognitionAttachments = sqliteTable("purchase_recognition_attachments", {
  id: text("id").primaryKey(),
  purchaseRecognitionId: text("purchase_recognition_id")
    .notNull()
    .references(() => purchaseRecognitions.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  storageType: text("storage_type").notNull().default("R2"),
  attachmentR2Path: text("attachment_r2_path"),
  externalUrl: text("external_url"),
  fileType: text("file_type").notNull().default("OTHER"),
  uploadedById: text("uploaded_by_id").notNull(),
  uploadedAt: integer("uploaded_at", { mode: "timestamp" }).notNull(),
});

export const purchaseRecognitionHistoryLogs = sqliteTable("purchase_recognition_history_logs", {
  id: text("id").primaryKey(),
  purchaseRecognitionId: text("purchase_recognition_id")
    .notNull()
    .references(() => purchaseRecognitions.id, { onDelete: "cascade" }),
  version: integer("version").notNull().default(1),
  action: text("action").notNull(),
  snapshotData: text("snapshot_data").notNull(),
  changedById: text("changed_by_id").notNull(),
  changedAt: integer("changed_at", { mode: "timestamp" }).notNull(),
  comment: text("comment"),
});

// L-1-b: 仕入計上と検収記録(入庫)の紐づけ。同じ納品を「検収から」「仕入から」の両方で支払って
// 二重支払になるのを、支払候補の警告で防ぐための参照専用テーブル(仕入計上の登録・更新時に記録する)。
// 分納(検収複数→仕入1)に対応するため中間テーブルとした。既存データは未紐づけのまま
export const purchaseRecognitionReceipts = sqliteTable(
  "purchase_recognition_receipts",
  {
    id: text("id").primaryKey(),
    purchaseRecognitionId: text("purchase_recognition_id")
      .notNull()
      .references(() => purchaseRecognitions.id, { onDelete: "cascade" }),
    itemReceiptId: text("item_receipt_id")
      .notNull()
      .references(() => itemReceiptHeaders.id),
  },
  (table) => [
    uniqueIndex("purchase_recognition_receipts_unique").on(
      table.purchaseRecognitionId,
      table.itemReceiptId,
    ),
  ],
);
