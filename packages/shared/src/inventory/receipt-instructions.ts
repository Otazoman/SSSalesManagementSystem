import * as v from "valibot";
import { quantityDecimals } from "../validation/quantity-decimals";

// 入荷指示(item_receipt_instruction*)の入力チェック・応答の定義。backend の入力チェック・service の型・frontend の型が同じ定義を使う。

export const receiptInstructionItemInputSchema = v.object({
  itemId: v.string("品目IDは必須です"),
  lotNumber: v.optional(v.string(), "NONE"),
  accountCode: v.optional(v.nullable(v.string())),
  instructedQuantity: v.pipe(
    v.number("数量は数値で指定してください"),
    v.minValue(0.001, "数量は0より大きい値を指定してください"),
    quantityDecimals(),
  ),
  memo: v.optional(v.nullable(v.string())),
  // BUG-071: 元の発注明細(任意。発注から作った明細のみ)
  orderItemId: v.optional(v.nullable(v.string())),
});

export const createReceiptInstructionSchema = v.object({
  // Item6 Phase6-4追加: 見積書と同様、管理番号を任意入力できるようにする。未指定時は自動採番する
  id: v.optional(v.nullable(v.string())),
  partnerId: v.string("仕入先は必須です"),
  warehouseId: v.string("倉庫IDは必須です"),
  instructedReceiveDate: v.string("入荷予定日は必須です"),
  items: v.pipe(
    v.array(receiptInstructionItemInputSchema),
    v.minLength(1, "明細を1件以上指定してください"),
  ),
  memo: v.optional(v.nullable(v.string())),
  // 追加要望F: 申請者が複数部門に所属する場合に選択した申請部門(任意)
  applicantDepartmentSurrogateId: v.optional(v.nullable(v.string())),
  // BUG-071: 「発注から選ぶ」で作った場合の元の発注(任意)
  orderId: v.optional(v.nullable(v.string())),
});

export type ReceiptInstructionItemInput = v.InferOutput<
  typeof receiptInstructionItemInputSchema
>;
export type CreateReceiptInstructionInput = v.InferOutput<
  typeof createReceiptInstructionSchema
>;

export const GetReceiptInstructionsQuerySchema = v.object({
  status: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  createdBy: v.optional(v.string()),
  // BUG-162: 番号(id)または元の発注番号(orderId)の部分一致(件名が無い指示のため。他の条件とは AND)
  keyword: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

export type GetReceiptInstructionsQuery = v.InferOutput<
  typeof GetReceiptInstructionsQuerySchema
>;

// Item6 Phase6-4: OTPダウンロード検証(外部公開)。宛先は倉庫マスタ登録メールへ固定するため、
// 見積のRequestDownloadOtpSchemaと異なりemail入力は不要
export const VerifyInstructionDownloadOtpSchema = v.object({
  otp: v.pipe(
    v.string(),
    v.regex(/^\d{4,8}$/, "確認コードは4〜8桁の数字で入力してください"),
  ),
});

export type VerifyInstructionDownloadOtpInput = v.InferOutput<
  typeof VerifyInstructionDownloadOtpSchema
>;

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 入荷指示ヘッダー1件(item_receipt_instructions の全列)
export const receiptInstructionHeaderRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  warehouseId: v.string(),
  instructedReceiveDate: jsonDateTime,
  status: v.string(),
  currentApprovalLayer: v.number(),
  approvalFlowId: v.nullable(v.string()),
  instructionDocumentR2Path: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  orderId: v.nullable(v.string()),
});

// 入荷指示明細1件(item_receipt_instruction_items の全列 + 消込状況の2項目)
export const receiptInstructionItemRecordSchema = v.object({
  id: v.string(),
  instructionHeaderId: v.nullable(v.string()),
  itemId: v.string(),
  lotNumber: v.string(),
  instructedQuantity: v.number(),
  accountCode: v.string(),
  memo: v.nullable(v.string()),
  orderItemId: v.nullable(v.string()),
  // 消込状況(実績の数量の合計・指示数量から引いた残り)。service が付ける
  fulfilledQuantity: v.number(),
  remainingQuantity: v.number(),
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
export const receiptInstructionPaginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 入荷指示一覧(GET /api/receipt-instructions): 常に {data, pagination}
export const receiptInstructionListResponseSchema = v.object({
  data: v.array(receiptInstructionHeaderRecordSchema),
  pagination: receiptInstructionPaginationMetaSchema,
});

// 入荷指示詳細(GET /api/receipt-instructions/:id): ヘッダー+明細(消込状況つき)
export const receiptInstructionDetailResponseSchema = v.object({
  header: receiptInstructionHeaderRecordSchema,
  items: v.array(receiptInstructionItemRecordSchema),
});

// 発行・再申請の応答(承認機能ON/OFFで message が変わる)
export const receiptInstructionSubmitResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  headerId: v.string(),
});

export type ReceiptInstructionHeaderRecord = v.InferInput<typeof receiptInstructionHeaderRecordSchema>;
export type ReceiptInstructionItemRecord = v.InferInput<typeof receiptInstructionItemRecordSchema>;
export type ReceiptInstructionListResponse = v.InferInput<typeof receiptInstructionListResponseSchema>;
export type ReceiptInstructionDetailResponse = v.InferInput<typeof receiptInstructionDetailResponseSchema>;
