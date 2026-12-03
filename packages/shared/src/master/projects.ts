import * as v from "valibot";

// プロジェクトマスタの入力チェック・応答の定義(段階D)。backend の入力チェック・service の型・frontend の型が同じ定義を使う。
// プロジェクトの状態は active・temporary の2つ(承認で有効にする。無効化の suspended は無効化の操作で入る)。
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す。

// 一覧の query(OpenAPI の説明用を兼ねる。handler は c.req.valid("query") で読む)
// page/limit は両方未指定なら配列、指定時は {data,pagination}
export const projectListQuerySchema = v.object({
  id: v.optional(v.string()),
  name: v.optional(v.string()),
  status: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
  page: v.optional(v.string()),
  limit: v.optional(v.string()),
});

// POST /register 登録ボディ
export const registerProjectBodySchema = v.object({
  // マスタコード自動採番: 未入力(null)の場合はサービス層でmaster_code_formatsの設定に基づき自動採番する
  id: v.optional(v.nullable(v.string())),
  name: v.pipe(v.string(), v.minLength(1, "プロジェクト名称は必須です")),
  memo: v.optional(v.nullable(v.string())),
  startDate: v.optional(v.nullable(v.string())),
  endDate: v.optional(v.nullable(v.string())),
});

// PUT /:id 更新ボディ
export const updateProjectBodySchema = v.object({
  name: v.pipe(v.string(), v.minLength(1, "プロジェクト名称は必須です")),
  memo: v.optional(v.nullable(v.string())),
  startDate: v.optional(v.nullable(v.string())),
  endDate: v.optional(v.nullable(v.string())),
  // BUG-097: 承認 ON の変更申請で、今の行を仮登録(temporary)にしてロックする時だけ送る(省略時は状態を変えない)
  status: v.optional(v.picklist(["active", "temporary"])),
});

// ---- 応答 ----
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// ページ情報(platform/http/pagination.ts の PaginationMeta)
export const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// プロジェクトマスタ1件(DB の projects 行。監査列を含む)
export const projectRecordSchema = v.object({
  id: v.string(),
  name: v.string(),
  memo: v.nullable(v.string()),
  startDate: v.nullable(jsonDateTime),
  endDate: v.nullable(jsonDateTime),
  status: v.string(),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/projects)
export const projectListResponseSchema = v.union([
  v.array(projectRecordSchema),
  v.object({
    data: v.array(projectRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 新規登録の応答(POST /api/projects/register)。status は承認機能の有効/無効で決まる初期状態
export const registerProjectResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.string(),
  status: v.string(),
});

// 更新・無効化・削除の応答({success, message})
export const projectMutationResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

export type RegisterProjectInput = v.InferOutput<typeof registerProjectBodySchema>;
export type UpdateProjectInput = v.InferOutput<typeof updateProjectBodySchema>;
export type ProjectListQuery = v.InferOutput<typeof projectListQuerySchema>;
/** JSON で受け取るプロジェクト1件(frontend が使う型) */
export type ProjectRecord = v.InferInput<typeof projectRecordSchema>;
/** backend の repository が返すプロジェクト1件(日時は Date) */
export type ProjectRecordRow = v.InferOutput<typeof projectRecordSchema>;
/** JSON で受け取る一覧の応答(frontend が使う型) */
export type ProjectListResponse = v.InferInput<typeof projectListResponseSchema>;
