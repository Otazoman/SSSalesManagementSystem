import * as v from "valibot";

// REQ-030 手順4b: 仕入先からの返金。元の伝票は、単体支払(未紐づけ)か、合計がマイナスの支払
export const SUPPLIER_REFUND_SOURCE_TYPES = ["CASH_DISBURSEMENT", "PAYMENT"] as const;

// 返金の方法(sales/refunds の REFUND_METHODS と同じ値)
const REFUND_METHODS = ["BANK_TRANSFER", "CASH", "OTHER"] as const;

export const SearchPurchaseRefundsQuerySchema = v.object({
  partnerId: v.optional(v.string()),
  sourceType: v.optional(v.picklist(SUPPLIER_REFUND_SOURCE_TYPES)),
  sourceId: v.optional(v.string()),
});
export type SearchPurchaseRefundsQuery = v.InferOutput<typeof SearchPurchaseRefundsQuerySchema>;

export const RegisterPurchaseRefundSchema = v.object({
  sourceType: v.picklist(SUPPLIER_REFUND_SOURCE_TYPES, "返金の元の伝票は 単体支払 か 支払 です"),
  sourceId: v.pipe(v.string(), v.minLength(1, "返金の元の伝票は必須です")),
  refundDate: v.pipe(v.string(), v.minLength(1, "返金日は必須です")),
  amount: v.pipe(v.number("金額は数値で指定してください"), v.integer("金額は整数で指定してください"), v.minValue(1, "金額は1円以上で指定してください")),
  method: v.optional(v.picklist(REFUND_METHODS), "BANK_TRANSFER"),
  memo: v.optional(v.nullable(v.string())),
});
export type RegisterPurchaseRefundPayload = v.InferOutput<typeof RegisterPurchaseRefundSchema>;

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す(units.ts と同じ作り)
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 仕入先からの返金1件(DB の refunds 行。監査列を含む)
export const purchaseRefundRecordSchema = v.object({
  id: v.string(),
  direction: v.string(),
  partnerId: v.string(),
  refundDate: jsonDateTime,
  amount: v.number(),
  method: v.string(),
  memo: v.nullable(v.string()),
  sourceType: v.string(),
  sourceId: v.string(),
  approvalStatus: v.string(),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧(GET /api/purchase-refunds): 返金日の新しい順の配列
export const purchaseRefundListResponseSchema = v.array(purchaseRefundRecordSchema);

// 登録の応答(POST /api/purchase-refunds/register)。承認が有効な時は journalPosted を返さない
export const registerPurchaseRefundResponseSchema = v.object({
  success: v.boolean(),
  id: v.string(),
  message: v.string(),
  journalPosted: v.optional(v.boolean()),
});

export type PurchaseRefundRecord = v.InferInput<typeof purchaseRefundRecordSchema>;
/** backend の service が返す返金1件(DB の行。日時は Date) */
export type PurchaseRefundRecordRow = v.InferOutput<typeof purchaseRefundRecordSchema>;
