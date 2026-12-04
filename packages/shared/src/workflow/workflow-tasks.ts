import * as v from "valibot";
import { paginationMetaSchema } from "../master/units";

// ワークフロータスク(承認・差戻し・取下げ)の書き込み API の応答(TSK-019 段階D)。2xx の応答だけを検査する

// 承認(1件)の応答: 次の段に回った時は、その段のロール名(無ければ null)
export const workflowTaskApproveResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  nextStepRoleName: v.nullable(v.string()),
});

// 一括承認の応答(件数の内訳と、次の段に回った件数・ロールごとの内訳)
export const workflowTaskBulkApproveResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  completedCount: v.number(),
  nextStepCount: v.number(),
  nextStepRoles: v.array(
    v.object({
      roleId: v.string(),
      roleName: v.string(),
      count: v.number(),
    }),
  ),
});

// 一括差戻しの応答(失敗が1件でもあれば success は false)
export const workflowTaskBulkRemandResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

// 承認の進み具合の1段(my-pending・history の詳細で使う)
export const workflowFlowProgressStepSchema = v.object({
  stepOrder: v.number(),
  stepName: v.nullable(v.string()),
  roleId: v.string(),
  roleName: v.string(),
  departmentId: v.nullable(v.string()),
  status: v.string(),
  performedBy: v.nullable(v.string()),
  performedAt: v.nullable(v.string()),
  comment: v.nullable(v.string()),
});

// 自分が承認すべきタスク1件(GET /my-pending)。Date は JSON では ISO 文字列になる
export const myPendingTaskItemSchema = v.object({
  logId: v.string(),
  requestId: v.string(),
  targetType: v.string(),
  targetId: v.string(),
  targetName: v.string(),
  layer: v.number(),
  requestType: v.string(),
  applicantId: v.string(),
  applicantDepartmentId: v.nullable(v.string()),
  createdAt: v.nullable(v.string()),
  previewData: v.unknown(),
  displayNames: v.record(v.string(), v.string()),
  flowProgress: v.array(workflowFlowProgressStepSchema),
});

// GET /my-pending の応答: page/limit 未指定時は配列、指定時は {data, pagination}
export const myPendingResponseSchema = v.union([
  v.array(myPendingTaskItemSchema),
  v.object({
    data: v.array(myPendingTaskItemSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 申請履歴の1行(一覧は中身を付けない。詳細 GET /history/:logId/detail では snapshot・flowProgress が入る)
export const workflowHistoryItemSchema = v.object({
  logId: v.string(),
  requestId: v.string(),
  targetType: v.string(),
  targetId: v.string(),
  targetName: v.string(),
  layer: v.number(),
  requestType: v.string(),
  applicantId: v.string(),
  applicantDepartmentId: v.nullable(v.string()),
  status: v.string(),
  comment: v.nullable(v.string()),
  performedAt: v.nullable(v.string()),
  approverName: v.nullable(v.string()),
  snapshotNew: v.unknown(),
  snapshotOld: v.unknown(),
  displayNames: v.record(v.string(), v.string()),
  parentStatus: v.string(),
  flowProgress: v.array(workflowFlowProgressStepSchema),
});

// GET /history の応答(常にページ単位。件数の内訳と、画面の判定に使う isAdmin を含む)
export const workflowHistoryListResponseSchema = v.object({
  data: v.array(workflowHistoryItemSchema),
  pagination: paginationMetaSchema,
  isAdmin: v.boolean(),
  counts: v.object({
    approved: v.number(),
    remanded: v.number(),
    pending: v.number(),
    canceled: v.number(),
  }),
});

// GET /request-status/:targetId の応答: 申請が無い時は hasRequest=false・status=null
export const workflowRequestStatusResponseSchema = v.union([
  v.object({
    hasRequest: v.literal(false),
    status: v.null(),
  }),
  v.object({
    hasRequest: v.literal(true),
    requestId: v.string(),
    status: v.string(),
    requestType: v.string(),
    applicantId: v.string(),
  }),
]);

// GET /edit-path/:targetId の応答: 解決できない時は path=null
export const workflowEditPathResponseSchema = v.object({
  path: v.nullable(v.string()),
});
