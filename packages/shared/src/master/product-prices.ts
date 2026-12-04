import * as v from "valibot";
import { quantityDecimals } from "../validation/quantity-decimals";

// 特値・単価マスタ(item_prices)の入力チェック・応答の定義。backend の入力チェック・応答の説明書・frontend の型が同じ定義を使う。
// (backend の product-price.schema.ts は、既存の読み込み先を変えないためここを再公開する)

// 状態の3つの値(DB の item_prices.status・画面の選択肢・CSV 取込と同じ)
export const ItemPriceStatusSchema = v.union([
  v.literal("temporary"),
  v.literal("active"),
  v.literal("suspended"),
]);

// 一覧取得 クエリパラメータ
export const GetProductPricesQuerySchema = v.object({
  itemId: v.optional(v.string()),
  priceType: v.optional(v.string()),
  partnerId: v.optional(v.string()),
  quantity: v.optional(v.string()),
  status: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
  // page/limit は handler が c.req.query() で読む(OpenAPI の説明用)。重複指定(配列)も従来どおり受け付ける
  page: v.optional(v.union([v.string(), v.array(v.string())])),
  limit: v.optional(v.union([v.string(), v.array(v.string())])),
});

// 個別登録・更新 ボディ
export const RegisterProductPriceSchema = v.object({
  id: v.optional(v.string()),
  itemId: v.pipe(v.string(), v.minLength(1, "itemIdは必須です")),
  priceType: v.pipe(v.string(), v.minLength(1, "priceTypeは必須です")),
  partnerId: v.optional(v.nullable(v.string())),
  minQuantity: v.optional(v.pipe(v.union([v.number(), v.string()]), quantityDecimals()), 0),
  unitPrice: v.optional(v.union([v.number(), v.string()]), 0),
  unitCode: v.optional(v.string(), "PCS"),
  status: v.optional(ItemPriceStatusSchema),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す。
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 単価設定1件(DB の item_prices 行。監査列を含む)。計算モード・マスタ管理モードで同じ形
export const productPriceRecordSchema = v.object({
  id: v.string(),
  itemId: v.string(),
  priceType: v.string(),
  partnerId: v.nullable(v.string()),
  minQuantity: v.number(),
  unitPrice: v.number(),
  unitCode: v.string(),
  status: ItemPriceStatusSchema,
  validFrom: jsonDateTime,
  validTo: v.nullable(jsonDateTime),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
export const productPricePaginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧: 計算モード(quantity 指定)・page/limit 未指定時は配列、マスタ管理モードで page/limit 指定時は {data, pagination}
export const productPriceListResponseSchema = v.union([
  v.array(productPriceRecordSchema),
  v.object({
    data: v.array(productPriceRecordSchema),
    pagination: productPricePaginationMetaSchema,
  }),
]);

// 個別登録・更新の応答(POST /api/product-prices/register)
export const registerProductPriceResponseSchema = v.object({
  success: v.boolean(),
  id: v.string(),
  message: v.string(),
});

// 削除・CSV取込の応答({success, message})
export const productPriceMessageResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

export type RegisterProductPriceInput = v.InferOutput<typeof RegisterProductPriceSchema>;
export type ItemPriceStatus = v.InferOutput<typeof ItemPriceStatusSchema>;
/** JSON で受け取る単価設定1件(frontend が使う型) */
export type ProductPriceRecord = v.InferInput<typeof productPriceRecordSchema>;
/** backend の service が返す単価設定1件(日時は Date) */
export type ProductPriceRecordRow = v.InferOutput<typeof productPriceRecordSchema>;
/** JSON で受け取る一覧の応答(frontend が使う型) */
export type ProductPriceListResponse = v.InferInput<typeof productPriceListResponseSchema>;
