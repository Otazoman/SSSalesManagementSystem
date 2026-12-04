import * as v from "valibot";
import { quantityDecimals } from "../validation/quantity-decimals";

// 品目構成(BOM: item_structures)の入力チェック・応答の定義。backend の入力チェック・応答の説明書・frontend の型が同じ定義を使う。
// (backend の item-structures.schema.ts は、既存の読み込み先を変えないためここを再公開する)

// 状態の3つの値(他マスタ・画面・CSV 取込と同じ)
export const ItemStructureStatusSchema = v.union([
  v.literal("temporary"),
  v.literal("active"),
  v.literal("suspended"),
]);

// GET / 検索クエリ
export const GetItemStructuresQuerySchema = v.object({
  parentItemId: v.optional(v.string()),
  childItemId: v.optional(v.string()),
  revision: v.optional(v.string()),
  // 画面の期間タブ(現行有効/期限切れ/将来適用/全て)と同じ動的な期間判定。現在時刻基準。
  periodStatus: v.optional(
    v.picklist(["current", "expired", "future", "all"]),
  ),
  status: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
  // page/limit は handler が c.req.query() で読む(OpenAPI の説明用)。重複指定(配列)も従来どおり受け付ける
  page: v.optional(v.union([v.string(), v.array(v.string())])),
  limit: v.optional(v.union([v.string(), v.array(v.string())])),
});

// POST /register 登録ボディ
export const RegisterItemStructureBodySchema = v.object({
  parentItemId: v.pipe(v.string(), v.minLength(1, "親品目は必須です")),
  childItemId: v.pipe(v.string(), v.minLength(1, "構成部品(子品目)は必須です")),
  revision: v.optional(v.string()),
  quantityRequired: v.optional(v.pipe(v.union([v.number(), v.string()]), quantityDecimals())),
  validFrom: v.optional(v.nullable(v.string())),
  validTo: v.optional(v.nullable(v.string())),
  memo: v.optional(v.nullable(v.string())),
  status: v.optional(ItemStructureStatusSchema),
});

// DELETE /:id パラメータ
export const IdParamSchema = v.object({
  id: v.string(),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す。
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 品目構成1件(一覧の応答。子品目の名称・状態・単価を結合した形)
export const itemStructureRecordSchema = v.object({
  id: v.string(),
  parentItemId: v.string(),
  parentItemName: v.nullable(v.string()),
  childItemId: v.string(),
  childItemName: v.string(),
  childItemStatus: ItemStructureStatusSchema,
  quantityRequired: v.number(),
  revision: v.string(),
  validFrom: jsonDateTime,
  validTo: v.nullable(jsonDateTime),
  memo: v.nullable(v.string()),
  status: ItemStructureStatusSchema,
  childUnitPrice: v.number(),
  subTotalCost: v.number(),
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
export const itemStructurePaginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/item-structures)
export const itemStructureListResponseSchema = v.union([
  v.array(itemStructureRecordSchema),
  v.object({
    data: v.array(itemStructureRecordSchema),
    pagination: itemStructurePaginationMetaSchema,
  }),
]);

// 個別登録・更新の応答(POST /api/item-structures/register)
export const registerItemStructureResponseSchema = v.object({
  success: v.boolean(),
  id: v.string(),
  message: v.string(),
});

// 無効化・削除・CSV取込の応答({success, message})
export const itemStructureMessageResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

// アクティブな親品目1件(GET /api/item-structures/active-parents): 品目ID と品目名
export const itemStructureActiveParentSchema = v.object({
  id: v.string(),
  name: v.string(),
});

// アクティブな親品目一覧(配列のみ)
export const itemStructureActiveParentsResponseSchema = v.array(itemStructureActiveParentSchema);

export type GetItemStructuresQuery = v.InferOutput<typeof GetItemStructuresQuerySchema>;
export type RegisterItemStructureInput = v.InferOutput<typeof RegisterItemStructureBodySchema>;
export type ItemStructureStatus = v.InferOutput<typeof ItemStructureStatusSchema>;
/** JSON で受け取る品目構成1件(frontend が使う型) */
export type ItemStructureRecord = v.InferInput<typeof itemStructureRecordSchema>;
/** backend の service が返す品目構成1件(日時は Date) */
export type ItemStructureRecordRow = v.InferOutput<typeof itemStructureRecordSchema>;
