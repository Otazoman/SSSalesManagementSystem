import * as v from "valibot";

// D1参照・編集(d1-explorer)の応答の定義(backend の応答・frontend の型が同じ定義を使う)

/** POST /rows/update・POST /rows/delete の応答(成功時。changes は変更・削除した行数) */
export const d1RowWriteResponseSchema = v.object({
  success: v.literal(true),
  changes: v.number(),
});

/** GET /usage の応答(DBごとの大きさと総容量。読めなかったDBは error を持つ) */
export const d1UsageResponseSchema = v.object({
  databases: v.array(
    v.object({
      key: v.string(),
      label: v.string(),
      sizeBytes: v.nullable(v.number()),
      sharedWith: v.array(v.string()),
      error: v.optional(v.string()),
    }),
  ),
  totalBytes: v.number(),
});

/** GET /databases の応答(閲覧可能なDB一覧) */
export const d1DatabaseListResponseSchema = v.array(
  v.object({
    key: v.string(),
    label: v.string(),
    writable: v.boolean(),
  }),
);

/** GET /tables の応答(テーブル・ビュー一覧) */
export const d1TableListResponseSchema = v.array(
  v.object({
    name: v.string(),
    type: v.string(),
  }),
);

const d1ColumnSchema = v.object({
  name: v.string(),
  type: v.string(),
  notNull: v.boolean(),
  primaryKey: v.boolean(),
  masked: v.boolean(),
});

/** GET /schema の応答(列定義の一覧) */
export const d1ColumnListResponseSchema = v.array(d1ColumnSchema);

/** GET /rows の応答。行の値は D1 のテーブルごとに異なるため、列名→値の任意の形にする */
export const d1RowsResponseSchema = v.object({
  columns: v.array(v.string()),
  rows: v.array(v.record(v.string(), v.unknown())),
  page: v.number(),
  pageSize: v.number(),
  hasMore: v.boolean(),
  primaryKeys: v.array(v.string()),
  writable: v.boolean(),
});

/** GET /count の応答 */
export const d1CountResponseSchema = v.object({
  total: v.number(),
});

/** GET /row の応答(対象1行と列定義) */
export const d1RowResponseSchema = v.object({
  row: v.record(v.string(), v.unknown()),
  columns: v.array(d1ColumnSchema),
});
