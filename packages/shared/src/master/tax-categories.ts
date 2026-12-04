import * as v from "valibot";
import { requiredString } from "../validation/common-schema";

// 消費税区分マスタの入力チェック・応答の定義は packages/shared/src/master/tax-categories.ts に1か所だけ置く
// (API の説明書(/api/openapi.json)・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。

// ---- 入力 ----
// 登録(POST /register)と更新(PUT /)は同じ入力
export const saveTaxCategorySchema = v.object({
  code: requiredString("税区分コードは必須です。"),
  name: requiredString("税区分名称は必須です。"),
  taxType: v.union([
    v.literal("EXEMPT"),
    v.literal("STANDARD"),
    v.literal("VARIABLE"),
  ]),
  taxRate: v.number(),
  validFrom: v.optional(v.nullable(v.string())),
  validTo: v.optional(v.nullable(v.string())),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 消費税区分1件(DB の tax_categories 行。監査列はない)
export const taxCategoryRecordSchema = v.object({
  code: v.string(),
  name: v.string(),
  taxType: v.picklist(["EXEMPT", "STANDARD", "VARIABLE"]),
  taxRate: v.number(),
  validFrom: v.nullable(jsonDateTime),
  validTo: v.nullable(jsonDateTime),
});

// 一覧の query(OpenAPI の説明用)。handler は c.req.query() で読む。page/limit は両方未指定なら配列、指定時は {data,pagination}
export const taxCategoryListQuerySchema = v.object({
  page: v.optional(v.string()),
  limit: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/tax-categories)
export const taxCategoryListResponseSchema = v.union([
  v.array(taxCategoryRecordSchema),
  v.object({
    data: v.array(taxCategoryRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 登録・更新の応答(POST /register・PUT /)
export const taxCategoryMessageResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

export type SaveTaxCategoryInput = v.InferOutput<typeof saveTaxCategorySchema>;
/** JSON で受け取る消費税区分1件(frontend が使う型) */
export type TaxCategoryRecord = v.InferInput<typeof taxCategoryRecordSchema>;
/** backend の service が返す消費税区分1件(DB の行。日時は Date) */
export type TaxCategoryRecordRow = v.InferOutput<typeof taxCategoryRecordSchema>;
/** JSON で受け取る一覧の応答(frontend が使う型) */
export type TaxCategoryListResponse = v.InferInput<typeof taxCategoryListResponseSchema>;
