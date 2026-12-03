// 特値・単価マスタの入力チェック・応答の定義は packages/shared/src/master/product-prices.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  ItemPriceStatusSchema,
  GetProductPricesQuerySchema,
  RegisterProductPriceSchema,
  productPriceRecordSchema,
  productPriceListResponseSchema,
  registerProductPriceResponseSchema,
  productPriceMessageResponseSchema,
} from "shared/master/product-prices";
export type {
  ItemPriceStatus,
  RegisterProductPriceInput,
  ProductPriceRecordRow,
} from "shared/master/product-prices";
