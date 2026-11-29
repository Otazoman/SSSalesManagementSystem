import * as v from "valibot";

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
