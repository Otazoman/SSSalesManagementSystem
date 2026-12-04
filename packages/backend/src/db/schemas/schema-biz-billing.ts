// ==========================================
// schema-biz-billing.ts: 請求・入金消込・単体入金・返金の業務テーブル
// ==========================================

import {
  sqliteTable,
  text,
  integer,
  real,
  AnySQLiteColumn,
  index,
} from "drizzle-orm/sqlite-core";
import { partners, taxCategories } from "./schema-core";
import { withAuditColumns } from "./schema-helpers";
import { salesOrders, salesInvoices } from "./schema-biz-sales";

// ==========================================
// 1e. 請求管理テーブル (billing)
// ==========================================
// 既にAPPROVED確定済みのsales_invoicesを束ねて請求書を発行する専用テーブル。
// 承認ワークフローは持たない(束ねる対象自体が承認済みのため)。
// mode=PER_TRANSACTIONは対象sales_invoiceが常に1件(サービス層でバリデーション)、
// PERIODICは複数件を集約する(periodStart/periodEndで対象期間を記録)
export const billingHeaders = sqliteTable("billing_headers", {
  id: text("id").primaryKey(),
  partnerId: text("partner_id")
    .notNull()
    .references(() => partners.id),
  title: text("title"),
  billingDate: integer("billing_date", { mode: "timestamp" }).notNull(),
  // PER_TRANSACTION=都度請求(対象売上1件のみ)、PERIODIC=締め請求(複数売上を集約)
  mode: text("mode").notNull(),
  periodStart: integer("period_start", { mode: "timestamp" }),
  periodEnd: integer("period_end", { mode: "timestamp" }),
  status: text("status").notNull().default("DRAFT"),
  totalAmount: integer("total_amount").notNull().default(0),
  taxAmount: integer("tax_amount").notNull().default(0),
  // 手動消込(payment_receipts)の合計額。都度再計算してここへ非正規化保存する
  reconciledAmount: integer("reconciled_amount").notNull().default(0),
  reconciliationStatus: text("reconciliation_status").notNull().default("UNRECONCILED"),
  invoicePdfR2Path: text("invoice_pdf_r2_path"),
  memo: text("memo"),
  // 請求の種別(NORMAL=通常 / ADVANCE=前受請求)と、前受請求の元の受注
  billingType: text("billing_type").notNull().default("NORMAL"),
  salesOrderId: text("sales_order_id").references(() => salesOrders.id),
  ...withAuditColumns(),
},
  (table) => [
    index("billing_headers_billing_date_idx").on(table.billingDate),
  ],
);

export const billingItems = sqliteTable("billing_items", {
  id: text("id").primaryKey(),
  billingHeaderId: text("billing_header_id")
    .notNull()
    .references(() => billingHeaders.id, { onDelete: "cascade" }),
  // 対象sales_invoice(束ねられる側)。作成時点の金額をスナップショットとして保持する。
  // K-4-3: 完全手動入力の行(明細を直接持つ)はnull(NOT NULL制約・FKを撤廃、2026-09-14)
  salesInvoiceId: text("sales_invoice_id").references(() => salesInvoices.id),
  amount: integer("amount").notNull(),
  taxAmount: integer("tax_amount").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  // K-4-3: 売上計上を介さない完全手動の請求書入力用(salesInvoiceId未設定の行のみ使う明細スナップショット)
  itemName: text("item_name"),
  quantity: real("quantity"),
  unitPrice: integer("unit_price"),
  taxCategoryCode: text("tax_category_code").references(() => taxCategories.code),
},
  (table) => [
    index("billing_items_header_idx").on(table.billingHeaderId),
  ],
);

// 手動消込(入金記録)。銀行データCSV自動取込・全銀形式対応は別フェーズのため、
// 画面からの手入力のみを想定する
export const paymentReceipts = sqliteTable("payment_receipts", {
  id: text("id").primaryKey(),
  billingHeaderId: text("billing_header_id")
    .notNull()
    .references(() => billingHeaders.id, { onDelete: "cascade" }),
  receivedDate: integer("received_date", { mode: "timestamp" }).notNull(),
  amount: integer("amount").notNull(),
  // BANK_TRANSFER=銀行振込、CASH=現金、OTHER=その他
  method: text("method").notNull().default("BANK_TRANSFER"),
  memo: text("memo"),
  // V-4: 単体入金(cash_receipts)を請求へ紐づけて作られた入金消込の場合、その単体入金のid。
  // 現金は単体入金の時点で前受金として仕訳済みのため、仕訳の対象(入金)からは除外する
  cashReceiptId: text("cash_receipt_id").references((): AnySQLiteColumn => cashReceipts.id),
  // 入金の不足を消込に含めた差額(税込)と理由(FEE=振込手数料、DISCOUNT=値引、OTHER=その他)。
  // 消込額には amount + adjustment_amount を数える(差額が無い入金は 0 / null)。差額の仕訳は理由ごとの勘定で別に起こす
  adjustmentAmount: integer("adjustment_amount").notNull().default(0),
  adjustmentReason: text("adjustment_reason"),
  reconciledById: text("reconciled_by_id").notNull(),
  reconciledAt: integer("reconciled_at", { mode: "timestamp" }).notNull(),
  // 承認の状態(PENDING=申請中、APPROVED=承認済、REMANDED=差戻し)。承認済みだけを消込額・仕訳に数える。
  // 既定は承認済(承認機能が OFF の時・今あるデータはそのまま有効)
  approvalStatus: text("approval_status").notNull().default("APPROVED"),
});

// ==========================================
// 追加要望L-1-a: 単体入金(請求を介さない入金)
// ==========================================
// 請求書に紐づかずに登録できる入金の記録(ユーザー確認済み: 新テーブルで入金ヘッダーを作り、後から請求へ紐づけ)。
// 既存のpayment_receipts(請求への入金消込。billingHeaderIdが必須)は変更しない。
// 請求へ紐づけると、既存の入金消込ロジック(BillingReconciliationService)でpayment_receiptsへ反映される。
// status: UNLINKED(未紐づけ) / LINKED(請求に紐づけ済み)
export const cashReceipts = sqliteTable("cash_receipts", {
  id: text("id").primaryKey(),
  partnerId: text("partner_id")
    .notNull()
    .references(() => partners.id),
  receiptDate: integer("receipt_date", { mode: "timestamp" }).notNull(),
  amount: integer("amount").notNull(),
  // BANK_TRANSFER / CASH / OTHER(payment_receiptsと同じ)
  method: text("method").notNull().default("BANK_TRANSFER"),
  memo: text("memo"),
  status: text("status").notNull().default("UNLINKED"),
  billingHeaderId: text("billing_header_id").references(() => billingHeaders.id),
  linkedAt: integer("linked_at", { mode: "timestamp" }),
  // 承認の状態(PENDING=申請中、APPROVED=承認済、REMANDED=差戻し)。承認済みだけを消込額・仕訳に数える。
  // 既定は承認済(承認機能が OFF の時・今あるデータはそのまま有効)
  approvalStatus: text("approval_status").notNull().default("APPROVED"),
  ...withAuditColumns(),
});

// 返金。元の伝票(単体入金・合計がマイナスの請求、単体支払・合計がマイナスの支払)とつなぐ。
// direction: TO_CUSTOMER(得意先へ返す) / FROM_SUPPLIER(仕入先から受け取る)
// sourceType: CASH_RECEIPT(仮受金の返金) / BILLING(売掛金の返金) / CASH_DISBURSEMENT / PAYMENT
// 承認は、得意先へは「入金の承認」、仕入先からは「支払消込の承認」に従う。仕訳は登録(承認が有効なら承認)の時に自動で起こす
export const refunds = sqliteTable("refunds", {
  id: text("id").primaryKey(),
  direction: text("direction").notNull(),
  partnerId: text("partner_id")
    .notNull()
    .references(() => partners.id),
  refundDate: integer("refund_date", { mode: "timestamp" }).notNull(),
  amount: integer("amount").notNull(),
  // BANK_TRANSFER / CASH / OTHER
  method: text("method").notNull().default("BANK_TRANSFER"),
  memo: text("memo"),
  sourceType: text("source_type").notNull(),
  sourceId: text("source_id").notNull(),
  // 承認の状態(PENDING=申請中、APPROVED=承認済、REMANDED=差戻し)。承認済みだけを消込額・仕訳に数える
  approvalStatus: text("approval_status").notNull().default("APPROVED"),
  ...withAuditColumns(),
});

// 単体入金の前受金を売上に充当した記録(売上ごと・単体入金ごとの充当額)。旧方式で作ったデータを残しており、現在は書き込まない。
// 単体入金ごとの未充当残 = 入金額 - 充当額の合計 として残高の分析で読む
export const cashReceiptAdvanceApplications = sqliteTable("cash_receipt_advance_applications", {
  id: text("id").primaryKey(),
  cashReceiptId: text("cash_receipt_id")
    .notNull()
    .references(() => cashReceipts.id),
  salesInvoiceId: text("sales_invoice_id")
    .notNull()
    .references(() => salesInvoices.id),
  amount: integer("amount").notNull(),
  appliedById: text("applied_by_id").notNull(),
  appliedAt: integer("applied_at", { mode: "timestamp" }).notNull(),
});
