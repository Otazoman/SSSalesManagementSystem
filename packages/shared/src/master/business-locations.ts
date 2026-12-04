import * as v from "valibot";

// 営業拠点マスタの入力チェック・応答の定義(段階D)。backend の入力チェック・service の型・frontend の型が同じ定義を使う。
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す。

// 営業拠点の状態。DB の business_locations.status・画面の選択肢・CSV 取込と同じ3つだけ受け付ける
export const BUSINESS_LOCATION_STATUSES = ["active", "temporary", "suspended"] as const;
export const businessLocationStatusPicklist = v.picklist(
  BUSINESS_LOCATION_STATUSES,
  "ステータスは active・temporary・suspended のいずれかを指定してください",
);

// 営業拠点の登録・更新共通ベーススキーマ(倉庫マスタよりFAX・メール・営業時間を除いた簡素な構成)
export const businessLocationUpsertSchema = v.object({
  // マスタコード自動採番: 新規登録時に未入力(null)の場合はサービス層でmaster_code_formatsの
  // 設定に基づき自動採番する(更新時は既存idがそのまま送られてくる想定)
  id: v.optional(v.nullable(v.string())),
  name: v.string("拠点名は必須です"),
  postalCode: v.optional(v.nullable(v.string())),
  address: v.optional(v.nullable(v.string())),
  phoneNumber: v.optional(v.nullable(v.string())),
  // REQ-003: FAX(省略時は変更しない)
  faxNumber: v.optional(v.nullable(v.string())),
  status: v.optional(businessLocationStatusPicklist, "temporary"),
  memo: v.optional(v.nullable(v.string())),
});

// 一括登録(CSV)スキーマ
export const bulkRegisterSchema = v.object({
  csvData: v.string("CSVデータは文字列で指定してください"),
});

// 一覧・CSVダウンロード共通の検索クエリ(OpenAPI の説明用を兼ねる。handler は c.req.valid("query") で読む)
// page/limit は両方未指定なら配列、指定時は {data,pagination}
export const businessLocationListQuerySchema = v.object({
  id: v.optional(v.string()),
  name: v.optional(v.string()),
  status: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
  page: v.optional(v.string()),
  limit: v.optional(v.string()),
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

// 営業拠点マスタ1件(DB の business_locations 行。監査列を含む)
export const businessLocationRecordSchema = v.object({
  id: v.string(),
  name: v.string(),
  postalCode: v.nullable(v.string()),
  address: v.nullable(v.string()),
  phoneNumber: v.nullable(v.string()),
  faxNumber: v.nullable(v.string()),
  status: v.string(),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/business-locations)
export const businessLocationListResponseSchema = v.union([
  v.array(businessLocationRecordSchema),
  v.object({
    data: v.array(businessLocationRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 新規登録の応答(POST /api/business-locations/register)
export const registerBusinessLocationResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.string(),
});

export type BusinessLocationUpsertInput = v.InferOutput<typeof businessLocationUpsertSchema>;
export type BulkRegisterInput = v.InferOutput<typeof bulkRegisterSchema>;
export type BusinessLocationListQuery = v.InferOutput<typeof businessLocationListQuerySchema>;
/** JSON で受け取る営業拠点1件(frontend が使う型) */
export type BusinessLocationRecord = v.InferInput<typeof businessLocationRecordSchema>;
/** backend の service が返す営業拠点1件(DB の行。日時は Date) */
export type BusinessLocationRecordRow = v.InferOutput<typeof businessLocationRecordSchema>;
/** JSON で受け取る一覧の応答(frontend が使う型) */
export type BusinessLocationListResponse = v.InferInput<typeof businessLocationListResponseSchema>;
