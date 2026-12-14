import * as v from "valibot";
import { quantityDecimals } from "../validation/quantity-decimals";
import { paginationMetaSchema } from "../master/units";

// Item10: sales-invoice.schema.tsと同じヘルパー方針
const optionalString = v.optional(v.nullable(v.string()));

const optionalNumber = v.optional(
  v.nullable(
    v.union([
      v.number(),
      v.pipe(
        v.string(),
        v.transform((val) => (val === "" ? 0 : Number(val))),
      ),
    ]),
  ),
);

// 一覧検索クエリのバリデーション
export const SearchPurchaseRecognitionsQuerySchema = v.object({
  id: v.optional(v.string()),
  title: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  partnerId: v.optional(v.string()),
  orderId: v.optional(v.string()),
  status: v.optional(v.string()),
  documentType: v.optional(v.string()),
  paymentStatus: v.optional(v.string()),
  itemName: v.optional(v.string()),
  purchasePerson: v.optional(v.string()),
  // BUG-162: 番号(id)または件名(title)の部分一致(伝票を一覧から選ぶ画面用。他の条件とは AND)
  keyword: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

// 明細行の型(v.looseObjectで未知プロパティを許容)
// Item10: sourceOrderItemIdは発注明細単位で仕入を起こす場合の参照(単独仕入/発注ヘッダー単位の場合はnull)
export const PurchaseRecognitionItemSchema = v.looseObject({
  itemId: v.string(),
  itemName: optionalString,
  sourceOrderItemId: optionalString,
  quantity: v.pipe(
    v.union([
      v.number(),
      v.pipe(
        v.string(),
        v.transform((val) => Number(val) || 0),
      ),
    ]),
    quantityDecimals(),
  ),
  unitPrice: v.union([
    v.number(),
    v.pipe(
      v.string(),
      v.transform((val) => Number(val) || 0),
    ),
  ]),
  memo: optionalString,
  unitCode: optionalString,
  taxCategoryCode: optionalString,
  // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
  accountCode: optionalString,
});

export const PurchaseRecognitionAttachmentInputSchema = v.looseObject({
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: optionalString,
  externalUrl: optionalString,
  fileType: v.optional(v.string()),
});

// 仕入登録・更新 JSONペイロード
export const PurchaseRecognitionPayloadSchema = v.looseObject({
  id: optionalString,
  title: optionalString,
  partnerId: v.optional(v.string()),
  supplierId: optionalString,
  orderId: optionalString,
  recognitionDate: v.string(),
  status: optionalString,
  // PURCHASE(既定)/RETURN/DISCOUNT/CORRECTION
  documentType: optionalString,
  originalRecognitionId: optionalString,
  totalAmount: optionalNumber,
  taxAmount: optionalNumber,
  memo: optionalString,
  companyDepartment: optionalString,
  company_department: optionalString,
  purchasePersonEmployeeNumber: optionalString,
  inputPersonEmployeeNumber: optionalString,
  companyName: optionalString,
  companyZip: optionalString,
  companyAddress: optionalString,
  companyTel: optionalString,
  companyFax: optionalString,
  paymentTerms: optionalString,
  // 追加要望: プロジェクト。発注からそのまま引き継ぐ。発注に依存しない単独仕入は手動選択できる
  projectId: optionalString,
  updatedBy: optionalString,
  historyComment: optionalString,
  items: v.optional(v.array(PurchaseRecognitionItemSchema)),
  attachments: v.optional(v.array(PurchaseRecognitionAttachmentInputSchema)),
  // L-1-b: この仕入計上の対象となる検収記録(入庫)のid。省略(未指定)=更新時は既存の紐づけを維持、
  // 空配列=紐づけ解除。通常仕入(PURCHASE)のみ対象
  receiptIds: v.optional(v.array(v.string())),
});

export type SearchPurchaseRecognitionsQuery = v.InferOutput<
  typeof SearchPurchaseRecognitionsQuerySchema
>;
export type PurchaseRecognitionPayload = v.InferOutput<typeof PurchaseRecognitionPayloadSchema>;

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す(units.ts と同じ作り)
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 仕入の添付ファイル1件(DB の行)
export const purchaseRecognitionAttachmentRecordSchema = v.object({
  id: v.string(),
  purchaseRecognitionId: v.string(),
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: v.nullable(v.string()),
  externalUrl: v.nullable(v.string()),
  fileType: v.string(),
  uploadedById: v.string(),
  uploadedAt: jsonDateTime,
});

// 仕入1件のヘッダー(DB の purchase_recognitions の全列。監査列を含む)。添付は含まない
export const purchaseRecognitionHeaderRecordSchema = v.object({
  id: v.string(),
  title: v.nullable(v.string()),
  partnerId: v.string(),
  orderId: v.nullable(v.string()),
  recognitionDate: jsonDateTime,
  status: v.string(),
  documentType: v.string(),
  originalRecognitionId: v.nullable(v.string()),
  totalAmount: v.number(),
  taxAmount: v.number(),
  memo: v.nullable(v.string()),
  // 自社の情報(登録時点の控え。画面の帳票表示で読む)
  companyName: v.nullable(v.string()),
  companyDepartment: v.nullable(v.string()),
  companyAddress: v.nullable(v.string()),
  companyTel: v.nullable(v.string()),
  companyFax: v.nullable(v.string()),
  paymentTerms: v.nullable(v.string()),
  purchasePersonEmployeeNumber: v.nullable(v.string()),
  inputPersonEmployeeNumber: v.nullable(v.string()),
  paymentStatus: v.string(),
  projectId: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 仕入1件(一覧の要素): ヘッダー + 添付ファイル
export const purchaseRecognitionRecordSchema = v.object({
  ...purchaseRecognitionHeaderRecordSchema.entries,
  attachments: v.array(purchaseRecognitionAttachmentRecordSchema),
  // BUG-158: 変更申請が承認待ちか
  hasPendingUpdateRequest: v.boolean(),
});

// 明細1行(purchase_recognition_items の全列)。詳細の応答に付く
export const purchaseRecognitionItemRecordSchema = v.object({
  id: v.string(),
  purchaseRecognitionId: v.string(),
  sourceOrderItemId: v.nullable(v.string()),
  itemId: v.nullable(v.string()),
  itemName: v.nullable(v.string()),
  inputType: v.nullable(v.string()),
  quantity: v.number(),
  unitPrice: v.number(),
  amount: v.number(),
  unitCode: v.nullable(v.string()),
  taxCategoryCode: v.nullable(v.string()),
  accountCode: v.nullable(v.string()),
  sortOrder: v.number(),
  memo: v.nullable(v.string()),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/purchase-recognitions)
export const purchaseRecognitionListResponseSchema = v.union([
  v.array(purchaseRecognitionRecordSchema),
  v.object({
    data: v.array(purchaseRecognitionRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 詳細(GET /api/purchase-recognitions/:id): 伝票 + 明細 + 添付(downloadUrl つき)+ 検収の紐づけ
export const purchaseRecognitionDetailResponseSchema = v.object({
  ...purchaseRecognitionHeaderRecordSchema.entries,
  items: v.array(purchaseRecognitionItemRecordSchema),
  attachments: v.array(
    v.object({
      ...purchaseRecognitionAttachmentRecordSchema.entries,
      downloadUrl: v.nullable(v.string()),
    }),
  ),
  receiptIds: v.array(v.string()),
  // BUG-158: 変更申請が承認待ちか
  hasPendingUpdateRequest: v.boolean(),
});

// 登録・更新・削除の応答(成功時の形)
export const purchaseRecognitionMutationResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.optional(v.string()),
});

// 発注から選択(ピッカー)用: 発注明細ごとの仕入残数量(GET /api/purchase-recognitions/order-progress/:orderId)
export const orderRecognitionProgressResponseSchema = v.array(
  v.object({
    sourceOrderItemId: v.string(),
    itemId: v.nullable(v.string()),
    itemName: v.nullable(v.string()),
    inputType: v.nullable(v.string()),
    quantity: v.number(),
    unitPrice: v.number(),
    unitCode: v.nullable(v.string()),
    taxCategoryCode: v.nullable(v.string()),
    accountCode: v.nullable(v.string()),
    basisQuantity: v.number(),
    recognizedQuantity: v.number(),
    remainingQuantity: v.number(),
    basis: v.picklist(["RECEIVED", "ORDERED"]),
  }),
);

export type PurchaseRecognitionRecord = v.InferInput<typeof purchaseRecognitionRecordSchema>;
/** backend の service が返す仕入1件(DB の行。日時は Date) */
export type PurchaseRecognitionRecordRow = v.InferOutput<typeof purchaseRecognitionRecordSchema>;
