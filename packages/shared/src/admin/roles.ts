import * as v from "valibot";

// ロールマスタの入力チェック・応答の定義(backend の入力チェック・service の型・frontend の型が同じ定義を使う)

// ---- 入力 ----
// ベース定義
// DEDUP-BE-09で発見した抜け穴の修正: trimしてから空文字チェックする順序に統一
//    (旧: 空文字チェック→trim だと、空白のみの入力が必須チェックを一旦通過してしまっていた)
const roleIdSchema = v.pipe(
  v.string("ロールIDは文字列で指定してください"),
  v.transform((val) => val.trim()),
  v.nonEmpty("ロールIDは必須です"),
  v.transform((val) => val.toLowerCase()),
);

const roleNameSchema = v.pipe(
  v.string("ロール名は文字列で指定してください"),
  v.transform((val) => val.trim()),
  v.nonEmpty("ロール名は必須です"),
);

const roleDescriptionSchema = v.optional(
  v.nullable(
    v.pipe(
      v.string(),
      v.transform((val) => val.trim() || null),
    ),
  ),
);

// 1. 新規作成用 (POST)
export const createRoleSchema = v.object({
  id: roleIdSchema,
  name: roleNameSchema,
  description: roleDescriptionSchema,
});

// 2. 更新用 (PUT)
export const updateRoleSchema = v.object({
  name: roleNameSchema,
  description: roleDescriptionSchema,
});

// 3. パラメータ用 (ID指定)
export const roleParamSchema = v.object({
  id: v.pipe(
    v.string(),
    v.transform((val) => val.trim()),
    v.nonEmpty("IDパラメータは必須です"),
    v.transform((val) => val.toLowerCase()),
  ),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// ロール1件(DB の roles 行)
export const roleRecordSchema = v.object({
  id: v.string(),
  name: v.string(),
  description: v.nullable(v.string()),
  createdAt: jsonDateTime,
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/roles)
export const roleListResponseSchema = v.union([
  v.array(roleRecordSchema),
  v.object({
    data: v.array(roleRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

export type CreateRoleInput = v.InferOutput<typeof createRoleSchema>;
export type UpdateRoleInput = v.InferOutput<typeof updateRoleSchema>;
/** JSON で受け取るロール1件(frontend が使う型) */
export type RoleRecord = v.InferInput<typeof roleRecordSchema>;
