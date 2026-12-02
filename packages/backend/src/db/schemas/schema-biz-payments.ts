// ==========================================
// schema-biz-payments.ts: 支払・支払消込・単体支払の業務テーブル
// ==========================================

import {
  sqliteTable,
  text,
  integer,
  AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import { partners } from "./schema-core";
import { withAuditColumns } from "./schema-helpers";
import { purchaseRecognitions } from "./schema-biz-purchase-recognitions";
import { orders } from "./schema-biz-purchase-orders";
import { itemReceiptHeaders } from "./schema-biz-receiving-shipping";

// ==========================================
// 1f. 支払管理テーブル (Item10 Phase5: payments)
// ==========================================
// Item10 Phase5: billing_headers/billing_items/payment_receipts(1e)と対称の設計。
// 既にAPPROVED確定済みのpurchase_recognitionsを束ねて支払を確定する専用テーブル。
// 承認ワークフローは持たない(束ねる対象自体が承認済みのため)。
// 適格請求書PDF発行に相当する要件は仕入側には無いため、PDF関連列・機能は持たない
// (検収書は既にPhase3のpurchase-recognitions側で発行済み)
export const paymentHeaders = sqliteTable("payment_headers", {
  id: text("id").primaryKey(),
  partnerId: text("partner_id")
    .notNull()
    .references(() => partners.id),
  title: text("title"),
  paymentDate: integer("payment_date", { mode: "timestamp" }).notNull(),
  // PER_TRANSACTION=都度支払(対象仕入1件のみ)、PERIODIC=締め支払(複数仕入を集約)
  mode: text("mode").notNull(),
  periodStart: integer("period_start", { mode: "timestamp" }),
  periodEnd: integer("period_end", { mode: "timestamp" }),
  status: text("status").notNull().default("DRAFT"),
  totalAmount: integer("total_amount").notNull().default(0),
  taxAmount: integer("tax_amount").notNull().default(0),
  // 手動消込(payment_disbursements)の合計額。都度再計算してここへ非正規化保存する
  reconciledAmount: integer("reconciled_amount").notNull().default(0),
  reconciliationStatus: text("reconciliation_status").notNull().default("UNRECONCILED"),
  memo: text("memo"),
  // REQ-030 手順6: 支払の種別(NORMAL=通常 / ADVANCE=前払の支払)と、前払の支払の元の発注
  paymentType: text("payment_type").notNull().default("NORMAL"),
  orderId: text("order_id").references(() => orders.id),
  ...withAuditColumns(),
});

// K-5-1/K-5-3: purchaseRecognitionIdをnullable化し、検収記録(item_receipt_headers)への参照列
// itemNameを追加した(billing_itemsと同じnullable方式)。1明細は次の3パターンのいずれかを表す:
// (1) purchaseRecognitionId設定=仕入計上経由、(2) itemReceiptId設定=検収記録経由(仕入計上を介さない)、
// (3) 両方null=完全手動入力(itemNameに品目名を保持)。amountは常に税込金額で統一する(taxAmountは内訳)
export const paymentHeaderItems = sqliteTable("payment_header_items", {
  id: text("id").primaryKey(),
  paymentHeaderId: text("payment_header_id")
    .notNull()
    .references(() => paymentHeaders.id, { onDelete: "cascade" }),
  // 対象purchase_recognition(束ねられる側)。作成時点の金額をスナップショットとして保持する
  purchaseRecognitionId: text("purchase_recognition_id").references(() => purchaseRecognitions.id),
  // K-5-1: 対象item_receipt_header(検収記録)。仕入計上を介さず直接支払対象にする場合に設定する
  itemReceiptId: text("item_receipt_id").references(() => itemReceiptHeaders.id),
  // K-5-3: 完全手動入力行の品目名(purchaseRecognitionId/itemReceiptIdどちらもnullの場合のみ設定)
  itemName: text("item_name"),
  amount: integer("amount").notNull(),
  taxAmount: integer("tax_amount").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
});

// Item10 Phase5: 手動消込(支払実績記録)。銀行データCSV自動取込・全銀形式対応は別フェーズのため、
// 画面からの手入力のみを想定する
export const paymentDisbursements = sqliteTable("payment_disbursements", {
  id: text("id").primaryKey(),
  paymentHeaderId: text("payment_header_id")
    .notNull()
    .references(() => paymentHeaders.id, { onDelete: "cascade" }),
  paidDate: integer("paid_date", { mode: "timestamp" }).notNull(),
  amount: integer("amount").notNull(),
  // BANK_TRANSFER=銀行振込、CASH=現金、OTHER=その他
  method: text("method").notNull().default("BANK_TRANSFER"),
  memo: text("memo"),
  reconciledById: text("reconciled_by_id").notNull(),
  reconciledAt: integer("reconciled_at", { mode: "timestamp" }).notNull(),
  // REQ-018: 承認の状態(PENDING=申請中、APPROVED=承認済、REMANDED=差戻し)。承認済みだけを消込額・仕訳に数える。
  // 既定は承認済(承認機能が OFF の時・今あるデータはそのまま有効)
  // REQ-030 手順3b: 単体支払の紐づけで作った支払消込なら、その単体支払(現金は単体支払の時点で仮払金として仕訳するため、「支払」の仕訳の対象にしない)
  // REQ-030 手順4b: 支払の不足を消込に含めた差額(税込)と理由(FEE=振込手数料、DISCOUNT=値引、OTHER=その他)。
  // 消込額には amount + adjustment_amount を数える。差額の仕訳(買掛金 / 理由ごとの勘定)は別に起こす
  adjustmentAmount: integer("adjustment_amount").notNull().default(0),
  adjustmentReason: text("adjustment_reason"),
  cashDisbursementId: text("cash_disbursement_id").references((): AnySQLiteColumn => cashDisbursements.id),
  approvalStatus: text("approval_status").notNull().default("APPROVED"),
});

// REQ-030 手順3b: 単体支払。何の支払か決まっていない支払の記録(単体入金と対)。登録すると「仮払金 / 現金預金」の仕訳を自動で起こし、
// 支払に紐づけると支払消込(payment_disbursements.cash_disbursement_id 有)を作り、「買掛金 / 仮払金」の振替の仕訳を自動で起こす。
// status: UNLINKED(未紐づけ) / LINKED(支払に紐づけ済み)。承認は「支払消込の承認」に従う
export const cashDisbursements = sqliteTable("cash_disbursements", {
  id: text("id").primaryKey(),
  partnerId: text("partner_id")
    .notNull()
    .references(() => partners.id),
  disbursementDate: integer("disbursement_date", { mode: "timestamp" }).notNull(),
  amount: integer("amount").notNull(),
  // BANK_TRANSFER / CASH / OTHER(payment_disbursements と同じ)
  method: text("method").notNull().default("BANK_TRANSFER"),
  memo: text("memo"),
  status: text("status").notNull().default("UNLINKED"),
  paymentHeaderId: text("payment_header_id").references(() => paymentHeaders.id),
  linkedAt: integer("linked_at", { mode: "timestamp" }),
  // 承認の状態(PENDING=申請中、APPROVED=承認済、REMANDED=差戻し)。既定は承認済(承認機能が OFF の時)
  approvalStatus: text("approval_status").notNull().default("APPROVED"),
  ...withAuditColumns(),
});
