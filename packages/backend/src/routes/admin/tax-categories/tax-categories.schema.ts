// 消費税区分マスタの入力チェック・応答の定義は packages/shared/src/master/tax-categories.ts に1か所だけ置く
// ここは既存の読み込み先(routes・service)を変えないための再公開。
export {
  saveTaxCategorySchema,
  taxCategoryRecordSchema,
  taxCategoryListQuerySchema,
  taxCategoryListResponseSchema,
  taxCategoryMessageResponseSchema,
} from "shared/master/tax-categories";
export type { SaveTaxCategoryInput, TaxCategoryRecordRow } from "shared/master/tax-categories";
