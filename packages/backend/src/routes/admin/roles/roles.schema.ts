// ロールマスタの入力チェック・応答の定義は packages/shared/src/admin/roles.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・service)を変えないための再公開。
export {
  createRoleSchema,
  updateRoleSchema,
  roleParamSchema,
  roleRecordSchema,
  roleListResponseSchema,
} from "shared/admin/roles";
export type { CreateRoleInput, UpdateRoleInput } from "shared/admin/roles";
