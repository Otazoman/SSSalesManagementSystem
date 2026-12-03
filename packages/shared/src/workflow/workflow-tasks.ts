import * as v from "valibot";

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
