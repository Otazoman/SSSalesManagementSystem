// ==========================================
// schema-biz-purchase-requests.ts: 購買申請の業務テーブル
// ==========================================

import {
  sqliteTable,
  text,
  integer,
  real,
} from "drizzle-orm/sqlite-core";
import { departments, partners, accounts, taxCategories, projects } from "./schema-core";
import { approvalFlows } from "./schema-workflow";
import { withAuditColumns } from "./schema-helpers";
import { salesOrders, salesOrderItems } from "./schema-biz-sales";

// ==========================================
// 3. 購買申請系
// ==========================================
export const purchaseRequests = sqliteTable("purchase_requests", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  departmentSurrogateId: text("department_surrogate_id")
    .notNull()
    .references(() => departments.surrogateId),
  applicantId: text("applicant_id").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  requestType: text("request_type").notNull().default("CONSUMABLE"),
  status: text("status").notNull(),
  currentApprovalLayer: integer("current_approval_layer").notNull().default(1),
  approvalFlowId: text("approval_flow_id").references(() => approvalFlows.id),
  totalAmount: integer("total_amount").notNull(),
  memo: text("memo"),
  // Phase3フォローアップ: 購買申請自体に仕入先を持たせる(見積の得意先選択に相当)。
  // 品目と同じ「マスタ選択(MASTER)/手入力(DIRECT)」両対応のため、partnersマスタへのFK参照は
  // 維持しつつ(手入力時はnullのまま)nullable、partnerNameを手入力時の自由入力名として併設
  partnerId: text("partner_id").references(() => partners.id),
  partnerName: text("partner_name"),
  // "MASTER" | "DIRECT"。未設定はMASTER相当
  partnerInputType: text("partner_input_type"),
  // J-2-e(2026-09-13ユーザー確認済み): 勘定科目欄を廃止しプロジェクトに置き換えた
  projectId: text("project_id").references(() => projects.id),
  // 見積のinputPersonEmployeeNumberと同じ「申請者(applicantId)とは別の、実際に入力した担当者」
  inputPersonEmployeeNumber: text("input_person_employee_number"),
  // 見積と同じく税額を保存(合計totalAmountは税込)
  taxAmount: integer("tax_amount"),
  // REQ-005: 直送(仕入先から得意先へ直接納品)の購買申請か、と直送元の受注。発注を作る時に引き継ぐ
  isDirectShipment: integer("is_direct_shipment", { mode: "boolean" }).notNull().default(false),
  directSalesOrderId: text("direct_sales_order_id").references(() => salesOrders.id),
  ...withAuditColumns(),
});

export const purchaseRequestItems = sqliteTable("purchase_request_items", {
  id: text("id").primaryKey(),
  requestId: text("request_id")
    .notNull()
    .references(() => purchaseRequests.id),
  // Phase3フォローアップ: quoteItemsと同じ「マスタ選択(MASTER)/手入力(DIRECT)」両対応のため、
  // NOT NULL+itemsマスタへのFK制約を撤廃(手入力時はマスタに存在しない値を保存する必要があるため)
  itemId: text("item_id"),
  quantity: real("quantity").notNull(),
  estimatedUnitPrice: integer("estimated_unit_price").notNull(),
  memo: text("memo"),
  // Item9: どの受注明細を満たすための調達かのトレーサビリティ(起票トリガー②受注紐付け)。
  // 任意起票(トリガー④)や欠品自動提案②(発注点方式)由来の行はnullのまま
  salesOrderItemId: text("sales_order_item_id").references(() => salesOrderItems.id),
  // Phase3フォローアップ: 見積のquoteItemsと同じ列構成に整合。unitCodeはFK無し(表示専用)
  unitCode: text("unit_code"),
  taxCategoryCode: text("tax_category_code").references(() => taxCategories.code),
  // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
  accountCode: text("account_code").references(() => accounts.code),
  sortOrder: integer("sort_order").notNull().default(0),
  // Phase3フォローアップ: quoteItemsと同じ「マスタ選択/手入力」両対応のための列。
  // itemNameは手入力(inputType="DIRECT")時の自由入力品目名(マスタ選択時は未設定)
  itemName: text("item_name"),
  // "MASTER"(itemsマスタから選択) | "DIRECT"(自由入力)。未設定の既存行はMASTER相当として扱う
  inputType: text("input_type"),
});

export const purchaseRequestAttachments = sqliteTable(
  "purchase_request_attachments",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id")
      .notNull()
      .references(() => purchaseRequests.id),
    purchaseRequestItemId: text("purchase_request_item_id").references(
      () => purchaseRequestItems.id,
    ),
    fileName: text("file_name").notNull(),
    // Phase3フォローアップ: storageType="R2"以外(共有リンク)ではR2パスを持たないためnullable化
    attachmentR2Path: text("attachment_r2_path"),
    uploadedById: text("uploaded_by_id").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
    uploadedAt: integer("uploaded_at", { mode: "timestamp" }).notNull(),
    // Phase3フォローアップ: quoteAttachmentsと同じR2/外部URL(共有リンク)両対応
    storageType: text("storage_type").notNull().default("R2"),
    externalUrl: text("external_url"),
  },
);
