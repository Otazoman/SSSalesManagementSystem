// ==========================================
// schema-biz-approval-requests.ts: 承認の申請の業務テーブル
// ==========================================

import {
  sqliteTable,
  text,
  integer,
} from "drizzle-orm/sqlite-core";
import { departments } from "./schema-core";
import { approvalFlows } from "./schema-workflow";
import { withAuditColumns } from "./schema-helpers";

// ==========================================
// 2. マスタ承認申請系
// ==========================================
export const masterApprovalRequests = sqliteTable("master_approval_requests", {
  id: text("id").primaryKey(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  requestType: text("request_type").notNull(),
  status: text("status").notNull(),
  // Item9 Phase2: startWorkflow()時点でマッチした承認フローを記録する(nullable、既存行は未設定のまま)。
  // processApproval()が次ステップ取得時に対象種別一致だけで再検索し、金額レンジ/matchFieldを
  // 無視してしまう不具合を修正するために追加。flowIdがnullの場合(移行前に作成されたPENDING申請)は
  // 従来通りtargetType一致の最初の有効フローにフォールバックする。
  flowId: text("flow_id").references(() => approvalFlows.id),
  // 追加要望F: 申請者が複数部門に所属する場合に選択した申請部門(nullable)。
  // startWorkflow()が申請者の所属部門であることを検証したうえでここに保存し、
  // 以降の承認者解決(resolveApprovers)は、承認フローのステップに部署指定が無い場合、
  // 申請時点で確定したこの値を一貫して使う(未設定ならuser_rolesからの推定にフォールバック)。
  applicantDepartmentSurrogateId: text(
    "applicant_department_surrogate_id",
  ).references(() => departments.surrogateId),
  applicantId: text("applicant_id").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  approverId: text("approver_id"), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  comment: text("comment"),
  attachmentR2Path: text("attachment_r2_path"),
  memo: text("memo"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const masterApprovalContexts = sqliteTable("master_approval_contexts", {
  id: text("id").primaryKey(),
  requestId: text("request_id")
    .notNull()
    .references(() => masterApprovalRequests.id),
  antiSocialCheckStatus: text("anti_social_check_status"),
  antiSocialCheckMemo: text("anti_social_check_memo"),
  contractType: text("contract_type"),
  contractValidFrom: integer("contract_valid_from", { mode: "timestamp" }),
  contractValidTo: integer("contract_valid_to", { mode: "timestamp" }),
  contractMemo: text("contract_memo"),
  drawingNumber: text("drawing_number"),
  specificationMemo: text("specification_memo"),
  generalMemo: text("general_memo"),
  ...withAuditColumns(),
});
