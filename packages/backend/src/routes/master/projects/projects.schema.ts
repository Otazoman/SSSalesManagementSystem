import * as v from "valibot";
// プロジェクトマスタの入力チェック・応答の定義は packages/shared/src/master/projects.ts に1か所だけ置く
// (API の説明書(/api/openapi.json)・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  projectListQuerySchema,
  registerProjectBodySchema,
  updateProjectBodySchema,
  projectRecordSchema,
  projectListResponseSchema,
  registerProjectResponseSchema,
  projectMutationResponseSchema,
} from "shared/master/projects";
export type { RegisterProjectInput, UpdateProjectInput, ProjectListQuery, ProjectRecordRow } from "shared/master/projects";

// パラメータ (:id)(routes だけが使う。shared には置かない)
export const IdParamSchema = v.object({
  id: v.string(),
});
