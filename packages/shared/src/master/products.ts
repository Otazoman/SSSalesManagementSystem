import * as v from "valibot";
import { requiredString } from "../validation/common-schema";

// 品目マスタ(items)の入力チェック・応答の定義。backend の入力チェック・応答の説明書・frontend の型が同じ定義を使う。
// (backend の products.schema.ts は、既存の読み込み先を変えないためここを再公開する)

// 添付ファイルの型(入力)
export const attachmentSchema = v.object({
  id: v.optional(v.string()),
  fileName: v.string(),
  storageType: v.optional(v.string(), "R2"),
  attachmentR2Path: v.optional(v.nullable(v.string())),
  externalUrl: v.optional(v.nullable(v.string())),
  fileType: v.optional(v.string(), "OTHER"),
});

// 検索用クエリパラメータ
export const searchProductsQuerySchema = v.object({
  id: v.optional(v.string()),
  name: v.optional(v.string()),
  // ▼ v.optional の中に v.optional を重ねるか、v.undefined() を含めることで型上も省略可能にします
  nameMode: v.optional(
    v.union([
      v.literal("partial"),
      v.literal("forward"),
      v.literal("backward"),
      v.literal("exact"),
    ]),
  ),
  barcode: v.optional(v.string()),
  // 候補検索用: 品目コード・品目名・商品バーコードのいずれかに含まれる(他の条件と AND)
  keyword: v.optional(v.string()),
  accountCode: v.optional(v.string()),
  status: v.optional(v.string()),
  filter: v.optional(v.string()),
  taxCategoryCode: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
  // page/limit は handler が c.req.query() で読む(OpenAPI の説明用)。重複指定(配列)も従来どおり受け付ける
  page: v.optional(v.union([v.string(), v.array(v.string())])),
  limit: v.optional(v.union([v.string(), v.array(v.string())])),
});

// 新規登録用ボディ
export const registerProductSchema = v.object({
  // マスタコード自動採番: 未入力(null)の場合はサービス層でmaster_code_formatsの設定に基づき自動採番する
  id: v.optional(v.nullable(v.string())),
  name: requiredString("品目名は必須です。"),
  isPurchased: v.optional(v.boolean(), false),
  isSales: v.optional(v.boolean(), false),
  isService: v.optional(v.boolean(), false),
  baseUnitCode: v.optional(v.string(), "pcs"),
  taxCategoryCode: v.optional(v.string(), "TAX_10"),
  productBarcode: v.optional(v.nullable(v.string())),
  accountCode: v.optional(v.nullable(v.string())),
  supplierId: v.optional(v.nullable(v.string())),
  supplierPartNumber: v.optional(v.nullable(v.string())),
  memo: v.optional(v.nullable(v.string())),
  standardSalesPrice: v.optional(v.union([v.number(), v.string()]), 0),
  standardPurchasePrice: v.optional(v.union([v.number(), v.string()]), 0),
  attachments: v.optional(v.array(attachmentSchema)),
  // 承認機能展開: 明示指定時はこちらを優先する(承認フローの仮ロック時にstatus="temporary"を
  // 明示送信するため)。未指定時はサービス層が会社設定のワークフロー有効フラグから決定する。
  status: v.optional(v.string()),
});

// 更新用ボディ
export const updateProductSchema = v.object({
  name: requiredString("品目名は必須です。"),
  isPurchased: v.optional(v.boolean(), false),
  isSales: v.optional(v.boolean(), false),
  isService: v.optional(v.boolean(), false),
  baseUnitCode: v.optional(v.string(), "pcs"),
  taxCategoryCode: v.optional(v.string(), "TAX_10"),
  productBarcode: v.optional(v.nullable(v.string())),
  accountCode: v.optional(v.nullable(v.string())),
  supplierId: v.optional(v.nullable(v.string())),
  supplierPartNumber: v.optional(v.nullable(v.string())),
  // DB の items.status・画面の選択肢と同じ3つだけ受け付ける(単位マスタと同じ)
  status: v.picklist(["active", "temporary", "suspended"], "ステータスは active・temporary・suspended のいずれかを指定してください"),
  memo: v.optional(v.nullable(v.string())),
  standardSalesPrice: v.optional(v.union([v.number(), v.string()]), 0),
  standardPurchasePrice: v.optional(v.union([v.number(), v.string()]), 0),
  attachments: v.optional(v.array(attachmentSchema)),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す。
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 添付ファイル1件(DB の item_attachments 行)
export const productAttachmentRecordSchema = v.object({
  id: v.string(),
  itemId: v.string(),
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: v.nullable(v.string()),
  externalUrl: v.nullable(v.string()),
  fileType: v.string(),
  uploadedById: v.string(),
  uploadedAt: jsonDateTime,
});

// 品目マスタ1件(検索の応答。単価マスタの標準単価を結合し、添付ファイルを含む)
export const productRecordSchema = v.object({
  id: v.string(),
  name: v.string(),
  isPurchased: v.boolean(),
  isSales: v.boolean(),
  isService: v.boolean(),
  baseUnitCode: v.string(),
  taxCategoryCode: v.string(),
  productBarcode: v.nullable(v.string()),
  accountCode: v.nullable(v.string()),
  supplierId: v.nullable(v.string()),
  supplierPartNumber: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  // DB の items.status と同じ3つ(画面の選択肢・更新の入力と同じ)
  status: v.picklist(["active", "temporary", "suspended"]),
  standardSalesPrice: v.number(),
  standardPurchasePrice: v.number(),
  attachments: v.array(productAttachmentRecordSchema),
});

// 品目コードの一括取得(GET /api/products/by-ids?ids=A,B,C)。カンマ区切りの文字列(件数の上限は route で検査)
export const productIdsQuerySchema = v.object({
  ids: v.optional(v.string()),
});

// 商品バーコード・品目コードでの照合(GET /api/products/by-scan-code?code=X)
export const productScanCodeQuerySchema = v.object({
  code: v.optional(v.string()),
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
export const productPaginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 検索: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/products)
export const productListResponseSchema = v.union([
  v.array(productRecordSchema),
  v.object({
    data: v.array(productRecordSchema),
    pagination: productPaginationMetaSchema,
  }),
]);

// 新規登録の応答(POST /api/products/register)
// 品目コードの一括取得の応答(GET /api/products/by-ids): 一覧と同じ形の配列
export const productByIdsResponseSchema = v.array(productRecordSchema);

// 読み取り(スキャン)の応答(GET /api/products/by-scan-code): 見つからない時は product が null
export const productScanLookupResponseSchema = v.object({
  product: v.nullable(productRecordSchema),
});

export const registerProductResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.string(),
});

// 更新・一時停止・削除・CSV取込の応答({success, message})
export const productMessageResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

export type RegisterProductInput = v.InferOutput<typeof registerProductSchema>;
export type UpdateProductInput = v.InferOutput<typeof updateProductSchema>;
export type SearchProductsQuery = v.InferOutput<typeof searchProductsQuerySchema>;
export type AttachmentInput = v.InferOutput<typeof attachmentSchema>;
/** 画面で添付ファイルを持つ形(入力と同じ形。応答の添付ファイルは追加の列を持つ) */
export type AttachmentFormValue = v.InferInput<typeof attachmentSchema>;
/** JSON で受け取る品目1件(frontend が使う型) */
export type ProductRecord = v.InferInput<typeof productRecordSchema>;
/** backend の service が返す品目1件(添付ファイルの日時は Date) */
export type ProductRecordRow = v.InferOutput<typeof productRecordSchema>;
/** JSON で受け取る検索の応答(frontend が使う型) */
export type ProductListResponse = v.InferInput<typeof productListResponseSchema>;

// 添付ファイルアップロードの応答(POST /upload)。成功時は { success, fileName, attachmentR2Path }
export const attachmentUploadResponseSchema = v.object({
  success: v.literal(true),
  fileName: v.string(),
  attachmentR2Path: v.string(),
});
