// ==========================================
// schema-biz-progress.ts: 進捗の業務テーブル
// ==========================================

import {
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { withAuditColumns } from "./schema-helpers";

// ==========================================
// Item12-2/12-4: 進捗確認の担当者設定
// ==========================================

// 工程ごとの既定担当(「この工程は誰が担当するか」の設定)。stageKeyは進捗確認の12工程キー
// (quote/sales_order/purchase_request/purchase_order/receipt_instruction/item_receipt/
// purchase_recognition/shipment_instruction/item_shipment/sales_invoice/billing/payment)。
// assigneeType='USER'ならassigneeRef=社員番号、'ROLE'ならassigneeRef=ロールID
export const progressStageOwners = sqliteTable("progress_stage_owners", {
  stageKey: text("stage_key").primaryKey(),
  assigneeType: text("assignee_type").notNull(),
  assigneeRef: text("assignee_ref").notNull(),
  ...withAuditColumns(),
});

// 案件×工程の個別割当(工程の既定担当を上書きする)。rootKind/rootIdは進捗確認の「案件の起点伝票」
export const progressCaseAssignments = sqliteTable(
  "progress_case_assignments",
  {
    id: text("id").primaryKey(),
    rootKind: text("root_kind").notNull(),
    rootId: text("root_id").notNull(),
    stageKey: text("stage_key").notNull(),
    employeeNumber: text("employee_number").notNull(),
    ...withAuditColumns(),
  },
  (table) => [
    uniqueIndex("progress_case_assignments_unique").on(table.rootKind, table.rootId, table.stageKey),
  ],
);

// 追加要望M-2-a: 進捗確認の「完了/進行中」の手動上書き(案件×工程)。分納・複数計上などで自動判定と
// 実態が合わない場合に、担当者が「完了にする」「進行中に戻す」を指定する。
// forcedState: COMPLETED / IN_PROGRESS(上書きを解除する場合は行を削除する)
export const progressCaseStageOverrides = sqliteTable(
  "progress_case_stage_overrides",
  {
    id: text("id").primaryKey(),
    rootKind: text("root_kind").notNull(),
    rootId: text("root_id").notNull(),
    stageKey: text("stage_key").notNull(),
    forcedState: text("forced_state").notNull(),
    ...withAuditColumns(),
  },
  (table) => [
    uniqueIndex("progress_case_stage_overrides_unique").on(table.rootKind, table.rootId, table.stageKey),
  ],
);

// 伝票単位の「完了/進行中」の手動設定。進捗確認は閲覧専用のため、更新は各伝票の画面から行い、
// 進捗確認はこの値を読んで工程の状態に反映する(自動判定が実態と合わない場合の補正: 分納・複数計上など)。
// stageKeyは進捗確認の工程キー(quote / sales_order / ... / payment)。forcedState: COMPLETED / IN_PROGRESS
// (設定を解除する場合は行を削除する)。上の案件×工程の上書き(progress_case_stage_overrides)は使わなくなった
export const documentCompletionOverrides = sqliteTable(
  "document_completion_overrides",
  {
    id: text("id").primaryKey(),
    stageKey: text("stage_key").notNull(),
    documentId: text("document_id").notNull(),
    forcedState: text("forced_state").notNull(),
    ...withAuditColumns(),
  },
  (table) => [
    uniqueIndex("document_completion_overrides_unique").on(table.stageKey, table.documentId),
  ],
);
