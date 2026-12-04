import * as v from "valibot";

// 機能権限マスタ(permissions)・画面マスタ・ロール別の権限の応答の定義。
// 入力(一括生成・ロール別の上書き)の定義は backend の permissions.schema.ts にある

// 画面マスタ1件(backend の constants/screens.ts の SCREEN_MASTER)
const screenDefinitionSchema = v.object({
  resource: v.string(),
  name: v.string(),
  category: v.picklist(["apply_approve", "daily_work", "accounting", "analytics", "log", "system_master", "business_master"]),
  icon: v.optional(v.string()),
  path: v.optional(v.string()),
  hideFromMenu: v.optional(v.boolean()),
});

// GET /api/admin/permissions/screens: 画面マスタの一覧(配列)
export const screenMasterResponseSchema = v.array(screenDefinitionSchema);

// 機能権限1件(DB の permissions 行)
export const permissionRecordSchema = v.object({
  id: v.string(),
  resource: v.string(),
  action: v.string(),
  name: v.string(),
  description: v.nullable(v.string()),
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/admin/permissions)
export const permissionListResponseSchema = v.union([
  v.array(permissionRecordSchema),
  v.object({
    data: v.array(permissionRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// GET /api/admin/permissions/role/:roleId: ロールに紐づく権限ID の配列
export const rolePermissionIdsResponseSchema = v.array(v.string());
