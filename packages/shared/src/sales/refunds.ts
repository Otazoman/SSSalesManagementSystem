import * as v from "valibot";

// TSK-019 段階D(文書): 得意先への返金(refunds, direction = TO_CUSTOMER)の入力・応答の定義。
// backend の refunds.schema.ts はここから再公開する(検証の内容は変えない)。

// REQ-030 手順4a: 得意先への返金。元の伝票は、単体入金(未紐づけ)か、合計がマイナスの請求
export const REFUND_METHODS = ["BANK_TRANSFER", "CASH", "OTHER"] as const;
export const CUSTOMER_REFUND_SOURCE_TYPES = ["CASH_RECEIPT", "BILLING"] as const;

export const SearchRefundsQuerySchema = v.object({
  partnerId: v.optional(v.string()),
  sourceType: v.optional(v.picklist(CUSTOMER_REFUND_SOURCE_TYPES)),
  sourceId: v.optional(v.string()),
});
export type SearchRefundsQuery = v.InferOutput<typeof SearchRefundsQuerySchema>;

export const RegisterRefundSchema = v.object({
  sourceType: v.picklist(CUSTOMER_REFUND_SOURCE_TYPES, "返金の元の伝票は 単体入金 か 請求 です"),
  sourceId: v.pipe(v.string(), v.minLength(1, "返金の元の伝票は必須です")),
  refundDate: v.pipe(v.string(), v.minLength(1, "返金日は必須です")),
  amount: v.pipe(v.number("金額は数値で指定してください"), v.integer("金額は整数で指定してください"), v.minValue(1, "金額は1円以上で指定してください")),
  method: v.optional(v.picklist(REFUND_METHODS), "BANK_TRANSFER"),
  memo: v.optional(v.nullable(v.string())),
});
export type RegisterRefundPayload = v.InferOutput<typeof RegisterRefundSchema>;

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 返金1件(DB の refunds 行。監査列を含む)
export const refundRecordSchema = v.object({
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

// 一覧(GET /api/sales-refunds): 返金の配列
export const refundListResponseSchema = v.array(refundRecordSchema);

// 登録の応答(POST /register)。承認が有効な時は journalPosted が無い
export const registerRefundResponseSchema = v.object({
  success: v.boolean(),
  id: v.string(),
  message: v.string(),
  journalPosted: v.optional(v.boolean()),
});

// 削除の応答(DELETE /:id)
export const deleteRefundResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

/** JSON で受け取る返金1件(frontend が使う型) */
export type RefundRecord = v.InferInput<typeof refundRecordSchema>;
/** backend の service が返す返金1件(DB の行。日時は Date) */
export type RefundRecordRow = v.InferOutput<typeof refundRecordSchema>;
