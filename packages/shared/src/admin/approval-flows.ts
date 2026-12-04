import * as v from "valibot";
import { requiredString } from "../validation/common-schema";

// 承認フローマスタの入力チェック・応答の定義(backend の入力チェック・service の型・frontend の型が同じ定義を使う)

// ---- 入力 ----
// ステップ単体の定義
export const stepSchema = v.object({
  approverRoleId: requiredString("承認者ロールIDは必須です"),
  targetDepartmentSurrogateId: v.optional(v.nullable(v.string())),
  stepName: v.optional(v.nullable(v.string())),
  memo: v.optional(v.nullable(v.string())),
});

// フロー作成・更新のリクエストボディ定義
export const createApprovalFlowSchema = v.object({
  name: v.pipe(
    v.string("名前は文字列で指定してください"),
    v.transform((s) => s.trim()),
    v.nonEmpty("名前は必須です"),
  ),
  requestType: requiredString("申請種別は必須です"),
  minAmount: v.optional(
    v.pipe(
      v.unknown(),
      v.transform((val) => Number(val) || 0),
    ),
    0,
  ),
  maxAmount: v.optional(
    v.pipe(
      v.unknown(),
      v.transform((val) => Number(val) || 0),
    ),
    0,
  ),
  steps: v.pipe(
    v.array(stepSchema),
    v.minLength(1, "ステップは1つ以上指定してください"),
  ),
  // 💡 isActive を追加（任意フィールド）
  isActive: v.optional(v.boolean()),
  // Item9 Phase2: 金額レンジに加え、申請payload内の任意フィールドでも分岐できる汎用マッチ軸(任意)。
  matchField: v.optional(v.nullable(v.string())),
  matchValue: v.optional(v.nullable(v.string())),
});

export type CreateApprovalFlowInput = v.InferOutput<typeof createApprovalFlowSchema>;

// 新規要望: 承認フローの申請経路プレビュー(2026-09-22確定)のクエリパラメータ定義
export const previewRouteQuerySchema = v.object({
  userId: requiredString("ユーザーは必須です"),
  targetType: requiredString("書類種別は必須です"),
  amount: v.pipe(
    v.string("金額は必須です"),
    v.transform((val) => Number(val)),
    v.number("金額は数値で指定してください"),
    v.minValue(0, "金額は0以上で指定してください"),
  ),
});

// ---- 応答 ----
// 承認フローのステップ1件(GET /api/approval-flows の steps の要素。ロール名・部門名を結合して返す)
export const approvalFlowStepRecordSchema = v.object({
  id: v.string(),
  flowId: v.string(),
  stepOrder: v.number(),
  approverRoleId: v.string(),
  roleName: v.string(),
  targetDepartmentSurrogateId: v.nullable(v.string()),
  targetDepartmentId: v.nullable(v.string()),
  targetDepartmentName: v.nullable(v.string()),
  stepName: v.nullable(v.string()),
  memo: v.nullable(v.string()),
});

// 承認フロー1件(ステップ込み)
export const approvalFlowRecordSchema = v.object({
  id: v.string(),
  name: v.string(),
  requestType: v.string(),
  minAmount: v.number(),
  maxAmount: v.number(),
  isActive: v.boolean(),
  matchField: v.nullable(v.string()),
  matchValue: v.nullable(v.string()),
  steps: v.array(approvalFlowStepRecordSchema),
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/approval-flows)
export const approvalFlowListResponseSchema = v.union([
  v.array(approvalFlowRecordSchema),
  v.object({
    data: v.array(approvalFlowRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 申請経路プレビュー(GET /api/approval-flows/preview-route)の応答。経路が無い時は matched=false のみ
const previewStepSchema = v.object({
  stepOrder: v.number(),
  stepName: v.nullable(v.string()),
  approverRoleId: v.string(),
  roleName: v.nullable(v.string()),
  targetDepartmentSurrogateId: v.nullable(v.string()),
  approverNames: v.array(v.string()),
  autoPassed: v.boolean(),
});

export const previewApprovalRouteResponseSchema = v.union([
  v.object({
    matched: v.literal(false),
    message: v.string(),
  }),
  v.object({
    matched: v.literal(true),
    message: v.string(),
    flowId: v.string(),
    flowName: v.string(),
    matchReason: v.string(),
    steps: v.array(previewStepSchema),
  }),
]);

export type ApprovalFlowRecord = v.InferInput<typeof approvalFlowRecordSchema>;
export type ApprovalFlowStepRecord = v.InferInput<typeof approvalFlowStepRecordSchema>;
export type PreviewApprovalRouteResponse = v.InferInput<typeof previewApprovalRouteResponseSchema>;
