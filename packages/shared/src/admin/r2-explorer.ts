import * as v from "valibot";

// R2エクスプローラー(r2-explorer)の応答の定義(backend の応答・frontend の型が同じ定義を使う)
// 日時は JSON では ISO 文字列(Date → string)

const r2FolderItemSchema = v.object({
  name: v.string(),
  path: v.string(),
  type: v.literal("folder"),
});

const r2FileItemSchema = v.object({
  name: v.string(),
  path: v.string(),
  type: v.literal("file"),
  size: v.number(),
  contentType: v.string(),
  uploaded: v.string(),
});

/** GET /objects の応答(フォルダ・ファイル一覧) */
export const r2ObjectListResponseSchema = v.object({
  currentPrefix: v.string(),
  parentPrefix: v.nullable(v.string()),
  items: v.array(v.union([r2FolderItemSchema, r2FileItemSchema])),
});

/** POST /objects/upload の応答(成功時) */
export const r2UploadResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  key: v.string(),
});

/** GET /buckets の応答(ブラウズ可能なバケット一覧) */
export const r2BucketListResponseSchema = v.array(
  v.object({
    key: v.string(),
    label: v.string(),
  }),
);

/** GET /usage の応答(バケットごとの使用容量と総容量。読めなかったバケットは error を持つ) */
export const r2UsageResponseSchema = v.object({
  buckets: v.array(
    v.object({
      key: v.string(),
      label: v.string(),
      objectCount: v.number(),
      totalBytes: v.number(),
      error: v.optional(v.string()),
    }),
  ),
  objectCount: v.number(),
  totalBytes: v.number(),
});
