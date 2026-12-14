import * as v from "valibot";
import { quantityDecimals } from "../validation/quantity-decimals";

// 購買申請の入力チェック・応答の定義は packages/shared/src/purchase/requisitions.ts に1か所だけ置く
// (backend の入力チェック・service の型・API の説明書(/api/openapi.json)・frontend の型が同じ定義を使う)。
// 段階D(documents): 入力のスキーマは backend の purchase-requisition.schema.ts から verbatim に移した(ルールもメッセージも変えない)。

// Helper: null, undefined, 空文字を安全に受容して文字列を返す(quote.schema.tsと同じ方針)
const optionalString = v.optional(v.nullable(v.string()));

// Helper: 数値、または数値に変換可能な文字列/null/undefinedを安全に受容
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

// Item9追加設計確定: 購買区分は当初案(消耗品/製品部材×都度/定期+前払の5種)から、
// 消耗品/製品部材の区別(会計科目区分のみの違いで挙動差が無い。明細ごとのaccountCodeで
// 別途管理される)を削り、都度/定期/前払の3種に簡素化(2026-09-03ユーザー確認済み)。
// 既存のpurchase_requests.requestType列をそのまま流用する。
export const PURCHASE_REQUISITION_CATEGORIES = [
  "ONE_TIME",
  "PERIODIC",
  "PREPAYMENT",
] as const;
export const PurchaseRequisitionCategorySchema = v.picklist(
  PURCHASE_REQUISITION_CATEGORIES,
);

// 一覧検索クエリのバリデーション
export const SearchPurchaseRequisitionsQuerySchema = v.object({
  id: v.optional(v.string()),
  title: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  status: v.optional(v.string()),
  requestType: v.optional(v.string()),
  applicantId: v.optional(v.string()),
  // 追加要望: 仕入先・含まれる商品での絞り込み検索
  partnerId: v.optional(v.string()),
  itemKeyword: v.optional(v.string()),
  // BUG-162: 番号(id)または件名(title)の部分一致(伝票を一覧から選ぶ画面用。他の条件とは AND)
  keyword: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

// 明細行の型。quote_itemsと同じ「マスタ選択(MASTER)/手入力(DIRECT)」両対応。
// itemIdはどちらの形式でも値を持つ(MASTER=マスタのID、DIRECT=自由入力のコード文字列。quotesと同じ扱い)。
// Phase3フォローアップ: 勘定科目はヘッダー(PurchaseRequisitionPayloadSchema.accountCode)へ移動、
// 明細にはquote_itemsと同じunitCode/taxCategoryCode/sortOrderを追加
export const PurchaseRequisitionItemSchema = v.looseObject({
  itemId: v.string(),
  itemName: optionalString,
  inputType: v.optional(v.picklist(["MASTER", "DIRECT"]), "MASTER"),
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
  estimatedUnitPrice: v.union([
    v.number(),
    v.pipe(
      v.string(),
      v.transform((val) => Number(val) || 0),
    ),
  ]),
  unitCode: optionalString,
  taxCategoryCode: optionalString,
  // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
  accountCode: optionalString,
  sortOrder: v.optional(
    v.union([
      v.number(),
      v.pipe(
        v.string(),
        v.transform((val) => Number(val) || 0),
      ),
    ]),
    0,
  ),
  memo: optionalString,
  // Item9 Phase4以降(受注紐付け)で使う。今回(Phase3、任意起票のみ)は常にnull固定
  salesOrderItemId: optionalString,
});

// 添付ファイルの型。quote_attachmentsと同じR2/外部URL(共有リンク)両対応
export const PurchaseRequisitionAttachmentInputSchema = v.looseObject({
  fileName: v.string(),
  storageType: v.optional(v.picklist(["R2", "GOOGLE_DRIVE"]), "R2"),
  attachmentR2Path: optionalString,
  externalUrl: optionalString,
});

// 購買申請登録・更新 JSON ペイロード用。仕入先は品目と同じ「マスタ選択(MASTER)/手入力(DIRECT)」両対応
export const PurchaseRequisitionPayloadSchema = v.looseObject({
  id: optionalString,
  title: v.string(),
  departmentSurrogateId: v.string(),
  requestType: v.optional(PurchaseRequisitionCategorySchema, "ONE_TIME"),
  // 取引先は必須(未指定・空欄・空白のみは 400)。下書きの保存でも、画面と同じく仕入先マスタからの指定を必須にする。
  // 発注(PurchaseOrderPayloadSchema)と同じ作り。CSV 取込はこのスキーマを通らない(取込の扱いは今のまま)
  partnerId: v.optional(
    v.pipe(
      v.string("仕入先をマスタから選択してください"),
      v.trim(),
      v.minLength(1, "仕入先をマスタから選択してください"),
    ),
    "",
  ),
  partnerName: optionalString,
  partnerInputType: v.optional(v.picklist(["MASTER", "DIRECT"]), "MASTER"),
  // J-2-e(2026-09-13ユーザー確認済み): 勘定科目欄を廃止しプロジェクトに置き換えた。ヘッダー1件につき1つ
  projectId: optionalString,
  // REQ-005: 直送の指定(受注から作成した場合のみ)。発注に引き継ぐ
  isDirectShipment: v.optional(v.boolean()),
  directSalesOrderId: optionalString,
  // 見積のsalesPersonEmployeeNumber/inputPersonEmployeeNumberと同じ2担当者分離。
  // applicantIdは既存列(従来はログイン操作者固定)だが、見積と同様に明示指定できるようにする
  applicantId: optionalString,
  inputPersonEmployeeNumber: optionalString,
  totalAmount: optionalNumber,
  taxAmount: optionalNumber,
  memo: optionalString,
  historyComment: optionalString,
  items: v.optional(v.array(PurchaseRequisitionItemSchema)),
  attachments: v.optional(v.array(PurchaseRequisitionAttachmentInputSchema)),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す
// (v.InferOutput の Date)。1つの定義から、両方の型を取る(units.ts と同じ)。
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 購買申請の添付1件(purchase_request_attachments の行)
export const purchaseRequisitionAttachmentRecordSchema = v.object({
  id: v.string(),
  requestId: v.string(),
  purchaseRequestItemId: v.nullable(v.string()),
  fileName: v.string(),
  attachmentR2Path: v.nullable(v.string()),
  uploadedById: v.string(),
  uploadedAt: jsonDateTime,
  storageType: v.string(),
  externalUrl: v.nullable(v.string()),
});

// 購買申請のヘッダー1件(purchase_requests の行。監査列を含む)
export const purchaseRequisitionRecordSchema = v.object({
  id: v.string(),
  title: v.string(),
  departmentSurrogateId: v.string(),
  applicantId: v.string(),
  requestType: v.string(),
  status: v.string(),
  currentApprovalLayer: v.number(),
  approvalFlowId: v.nullable(v.string()),
  totalAmount: v.number(),
  memo: v.nullable(v.string()),
  partnerId: v.nullable(v.string()),
  partnerName: v.nullable(v.string()),
  partnerInputType: v.nullable(v.string()),
  projectId: v.nullable(v.string()),
  inputPersonEmployeeNumber: v.nullable(v.string()),
  taxAmount: v.nullable(v.number()),
  isDirectShipment: v.boolean(),
  directSalesOrderId: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧の1件: ヘッダー + 添付(GET /api/purchase-requisitions)
export const purchaseRequisitionListItemSchema = v.object({
  ...purchaseRequisitionRecordSchema.entries,
  attachments: v.array(purchaseRequisitionAttachmentRecordSchema),
  // BUG-158: 変更申請が承認待ちか
  hasPendingUpdateRequest: v.boolean(),
});

// 明細1行(purchase_request_items の行)
export const purchaseRequisitionItemRecordSchema = v.object({
  id: v.string(),
  requestId: v.string(),
  itemId: v.nullable(v.string()),
  quantity: v.number(),
  estimatedUnitPrice: v.number(),
  memo: v.nullable(v.string()),
  salesOrderItemId: v.nullable(v.string()),
  unitCode: v.nullable(v.string()),
  taxCategoryCode: v.nullable(v.string()),
  accountCode: v.nullable(v.string()),
  sortOrder: v.number(),
  itemName: v.nullable(v.string()),
  inputType: v.nullable(v.string()),
});

// 詳細の添付1件: 行 + 配信用の downloadUrl(外部URL、または自アプリのダウンロード URL。どちらも無ければ null)
export const purchaseRequisitionDetailAttachmentSchema = v.object({
  ...purchaseRequisitionAttachmentRecordSchema.entries,
  downloadUrl: v.nullable(v.string()),
});

// 詳細(GET /api/purchase-requisitions/:id): ヘッダー + 明細 + 添付
export const purchaseRequisitionDetailSchema = v.object({
  ...purchaseRequisitionRecordSchema.entries,
  items: v.array(purchaseRequisitionItemRecordSchema),
  attachments: v.array(purchaseRequisitionDetailAttachmentSchema),
  // BUG-158: 変更申請が承認待ちか
  hasPendingUpdateRequest: v.boolean(),
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
export const purchaseRequisitionPaginationSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/purchase-requisitions)
export const purchaseRequisitionListResponseSchema = v.union([
  v.array(purchaseRequisitionListItemSchema),
  v.object({
    data: v.array(purchaseRequisitionListItemSchema),
    pagination: purchaseRequisitionPaginationSchema,
  }),
]);

// 新規登録の応答(POST /api/purchase-requisitions)
export const registerPurchaseRequisitionResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.string(),
});

export type SearchPurchaseRequisitionsQuery = v.InferOutput<
  typeof SearchPurchaseRequisitionsQuerySchema
>;
export type PurchaseRequisitionPayload = v.InferOutput<typeof PurchaseRequisitionPayloadSchema>;
export type PurchaseRequisitionCategory = v.InferOutput<typeof PurchaseRequisitionCategorySchema>;
/** JSON で受け取る購買申請ヘッダー1件(frontend が使う型) */
export type PurchaseRequisitionRecordJson = v.InferInput<typeof purchaseRequisitionRecordSchema>;
/** JSON で受け取る一覧の応答(frontend が使う型) */
export type PurchaseRequisitionListResponse = v.InferInput<typeof purchaseRequisitionListResponseSchema>;
/** JSON で受け取る詳細の応答(frontend が使う型) */
export type PurchaseRequisitionDetailResponse = v.InferInput<typeof purchaseRequisitionDetailSchema>;
