import * as v from "valibot";
import { requiredString } from "../validation/common-schema";

// 日付文字列を Date オブジェクトに変換する(入力は ISO 文字列で届き、service は Date で扱う)
const dateTransform = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 一覧・CSV ダウンロードの query の検証(backend の vValidator で使う。未知の query は無視される)
export const getDepartmentsQuerySchema = v.object({
  status: v.optional(v.picklist(["active", "inactive", "all"]), "active"),
  filter: v.optional(v.string()),
  targetDate: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

// 一覧の query(OpenAPI の説明用)。page/limit は handler が c.req.query() で読む(両方未指定なら配列、指定時は {data,pagination})
export const departmentListQuerySchema = v.object({
  ...getDepartmentsQuerySchema.entries,
  page: v.optional(v.string()),
  limit: v.optional(v.string()),
});

// 新規登録用ボディ
export const createDepartmentSchema = v.object({
  id: requiredString("部署IDを入力してください"),
  name: requiredString("部署名を入力してください"),
  parentDepartmentId: v.optional(v.nullable(v.string())),
  memo: v.optional(v.nullable(v.string())),
  validFrom: v.optional(v.nullable(dateTransform)),
  validTo: v.optional(v.nullable(dateTransform)),
});

// 更新用ボディ
export const updateDepartmentSchema = v.object({
  id: v.optional(v.string()),
  name: requiredString("部署名を入力してください"),
  parentDepartmentId: v.optional(v.nullable(v.string())),
  memo: v.optional(v.nullable(v.string())),
  validFrom: v.optional(v.nullable(dateTransform)),
  validTo: v.optional(v.nullable(dateTransform)),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す
// (v.InferOutput の Date)。1つの定義から、両方の型を取る。
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 部署マスタ1件(親部署の部署コード・親の surrogateId・監査列を含む。service の toDepartmentDto の形)
export const departmentRecordSchema = v.object({
  surrogateId: v.string(),
  id: v.string(),
  name: v.string(),
  parentDepartmentId: v.nullable(v.string()),
  parentDepartmentSurrogateId: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  validFrom: jsonDateTime,
  validTo: v.nullable(jsonDateTime),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/departments)
export const departmentListResponseSchema = v.union([
  v.array(departmentRecordSchema),
  v.object({
    data: v.array(departmentRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 登録・変更・無効化・復元・CSV 取込の成功応答(固定の形)
export const departmentMutationResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

export type GetDepartmentsQueryInput = v.InferOutput<typeof getDepartmentsQuerySchema>;
export type CreateDepartmentInput = v.InferOutput<typeof createDepartmentSchema>;
export type UpdateDepartmentInput = v.InferOutput<typeof updateDepartmentSchema>;
/** JSON で受け取る部署1件(frontend が使う型) */
export type DepartmentRecord = v.InferInput<typeof departmentRecordSchema>;
/** backend の service が返す部署1件(日時は Date) */
export type DepartmentRecordRow = v.InferOutput<typeof departmentRecordSchema>;
/** JSON で受け取る一覧の応答(frontend が使う型) */
export type DepartmentListResponse = v.InferInput<typeof departmentListResponseSchema>;
