// 品目の分類(分析専用。品目マスタとは別に持つ)の入力チェック・応答の定義。
// backend の入力チェック・応答の検査と、frontend の型が同じ定義を使う。
// 1つの品目を複数の分類に入れられる。分類は承認の対象にしない。
import * as v from "valibot";
import { requiredTrimmedString } from "../validation/common-schema";

/** 分類コードの最大の文字数 */
export const ITEM_CATEGORY_CODE_MAX_LENGTH = 20;

/** 分類の一覧の絞り込み(includeInactive=true の時は無効の分類も含める) */
export const ITEM_CATEGORY_INCLUDE_INACTIVE_VALUES = ["true", "false"] as const;

const itemCategoryCodeSchema = v.pipe(
  v.string("分類コードを指定してください"),
  v.transform((val) => val.trim().toUpperCase()),
  v.nonEmpty("分類コードは必須です。"),
  v.maxLength(ITEM_CATEGORY_CODE_MAX_LENGTH, `分類コードは${ITEM_CATEGORY_CODE_MAX_LENGTH}文字以内で指定してください`),
);

const sortOrderSchema = v.pipe(
  v.number("並び順は数字で指定してください"),
  v.integer("並び順は整数で指定してください"),
  v.minValue(0, "並び順は0以上で指定してください"),
);

const memoSchema = v.nullable(v.pipe(v.string(), v.maxLength(1000, "メモは1000文字以内で指定してください")));

// 新規登録用ボディ(並び順・有効・メモは省略できる。省略時は 0・有効・空)
export const createItemCategorySchema = v.object({
  code: itemCategoryCodeSchema,
  name: requiredTrimmedString("分類名は必須です。"),
  sortOrder: v.optional(sortOrderSchema, 0),
  isActive: v.optional(v.boolean("有効は true か false で指定してください"), true),
  memo: v.optional(memoSchema, null),
});

// 更新用ボディ(分類コードは変えない。URL の /:code で指定する)
export const updateItemCategorySchema = v.object({
  name: requiredTrimmedString("分類名は必須です。"),
  sortOrder: sortOrderSchema,
  isActive: v.boolean("有効は true か false で指定してください"),
  memo: memoSchema,
});

// 分類に紐づける品目の全体の置き換え(PUT /:code/items)。空配列は「紐づけを全部外す」
export const replaceItemCategoryItemsSchema = v.object({
  itemIds: v.pipe(
    v.array(v.pipe(v.string(), v.transform((val) => val.trim()), v.nonEmpty("品目コードは空にできません。"))),
    v.maxLength(5000, "1回に紐づけられる品目は5000件までです"),
  ),
});

// 一覧の query(GET /)
export const itemCategoryListQuerySchema = v.object({
  includeInactive: v.optional(
    v.picklist(ITEM_CATEGORY_INCLUDE_INACTIVE_VALUES, "includeInactive は true か false です"),
    "false",
  ),
});

// ---- 応答 ----
/** 分類1件(一覧の行。itemCount は紐づいている品目の数) */
export const itemCategoryRecordSchema = v.object({
  code: v.string(),
  name: v.string(),
  sortOrder: v.number(),
  isActive: v.boolean(),
  memo: v.nullable(v.string()),
  itemCount: v.number(),
});

/** 一覧: 配列(並び順・分類コードの順) */
export const itemCategoryListResponseSchema = v.array(itemCategoryRecordSchema);

/** 分類に紐づく品目1件 */
export const itemCategoryItemSchema = v.object({
  itemId: v.string(),
  name: v.string(),
});

/** 分類の品目の一覧(GET /:code/items) */
export const itemCategoryItemsResponseSchema = v.object({
  code: v.string(),
  name: v.string(),
  items: v.array(itemCategoryItemSchema),
});

/** 紐づけの置き換えの応答(PUT /:code/items) */
export const replaceItemCategoryItemsResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  count: v.number(),
});

export type CreateItemCategoryInput = v.InferOutput<typeof createItemCategorySchema>;
export type UpdateItemCategoryInput = v.InferOutput<typeof updateItemCategorySchema>;
export type ReplaceItemCategoryItemsInput = v.InferOutput<typeof replaceItemCategoryItemsSchema>;
/** JSON で受け取る分類1件(frontend が使う型) */
export type ItemCategoryRecord = v.InferOutput<typeof itemCategoryRecordSchema>;
export type ItemCategoryItemsResponse = v.InferOutput<typeof itemCategoryItemsResponseSchema>;
