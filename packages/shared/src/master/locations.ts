import * as v from "valibot";
import { paginationMetaSchema } from "./units";

// ---- 入力 ----
// 新規登録用ボディ(POST /api/locations/register)
export const registerLocationSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1, "ロケーションIDは必須です")),
  warehouseId: v.pipe(v.string(), v.minLength(1, "倉庫IDは必須です")),
  name: v.pipe(v.string(), v.minLength(1, "ロケーション名は必須です")),
  memo: v.optional(v.nullable(v.string())),
});

// 更新用ボディ(PUT /api/locations/:id)
export const updateLocationSchema = v.object({
  warehouseId: v.pipe(v.string(), v.minLength(1, "倉庫IDは必須です")),
  name: v.pipe(v.string(), v.minLength(1, "ロケーション名は必須です")),
  memo: v.optional(v.nullable(v.string())),
  // DB の locations.status・画面の選択肢・CSV 取込と同じ3つだけ受け付ける
  status: v.picklist(["active", "temporary", "suspended"], "ステータスは active・temporary・suspended のいずれかを指定してください"),
});

// 一覧の検索条件(GET /api/locations の検査に使う。page/limit は別途 locationListQuerySchema で説明する)
export const getLocationsQuerySchema = v.object({
  id: v.optional(v.string()),
  warehouseId: v.optional(v.string()),
  name: v.optional(v.string()),
  // 候補検索用: ロケーションID・ロケーション名のどちらかに含まれる(他の条件と AND)
  keyword: v.optional(v.string()),
  status: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

// 一覧の query(OpenAPI の説明用)。検索条件に加え、handler が c.req.query() で読む page/limit を載せる
export const locationListQuerySchema = v.object({
  ...getLocationsQuerySchema.entries,
  page: v.optional(v.string()),
  limit: v.optional(v.string()),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// ロケーションマスタ1件(DB の locations 行。監査列を含む)
export const locationRecordSchema = v.object({
  id: v.string(),
  warehouseId: v.string(),
  name: v.string(),
  memo: v.nullable(v.string()),
  status: v.string(),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/locations)
export const locationListResponseSchema = v.union([
  v.array(locationRecordSchema),
  v.object({
    data: v.array(locationRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// ロケーションIDの一括取得(GET /api/locations/by-ids?ids=A,B)。カンマ区切りの文字列(件数の上限は route で検査)
export const locationIdsQuerySchema = v.object({
  ids: v.optional(v.string()),
});

// ロケーションIDの一括取得の応答(GET /api/locations/by-ids): 一覧と同じ形の配列(状態は問わない)
export const locationByIdsResponseSchema = v.array(locationRecordSchema);

// 新規登録の応答(POST /api/locations/register)。status は承認機能の有効/無効で決まる初期状態
export const registerLocationResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  status: v.string(),
});

export type RegisterLocationInput = v.InferOutput<typeof registerLocationSchema>;
export type UpdateLocationInput = v.InferOutput<typeof updateLocationSchema>;
export type GetLocationsQuery = v.InferOutput<typeof getLocationsQuerySchema>;
/** JSON で受け取るロケーション1件(frontend が使う型) */
export type LocationRecord = v.InferInput<typeof locationRecordSchema>;
/** backend の service が返すロケーション1件(DB の行。日時は Date) */
export type LocationRecordRow = v.InferOutput<typeof locationRecordSchema>;
/** JSON で受け取る一覧の応答(frontend が使う型) */
export type LocationListResponse = v.InferInput<typeof locationListResponseSchema>;
/** backend の service が返す {data, pagination}(日時は Date) */
export type LocationPageRow = { data: LocationRecordRow[]; pagination: v.InferOutput<typeof paginationMetaSchema> };
