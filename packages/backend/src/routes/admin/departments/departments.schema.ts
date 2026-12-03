// 部署マスタの入力チェック・応答の定義は packages/shared/src/master/departments.ts に1か所だけ置く
// (API の説明書・backend の入力チェック・service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・service)を変えないための再公開。
export {
  getDepartmentsQuerySchema,
  departmentListQuerySchema,
  createDepartmentSchema,
  updateDepartmentSchema,
  departmentRecordSchema,
  departmentListResponseSchema,
  departmentMutationResponseSchema,
} from "shared/master/departments";
export type {
  GetDepartmentsQueryInput,
  CreateDepartmentInput,
  UpdateDepartmentInput,
} from "shared/master/departments";
