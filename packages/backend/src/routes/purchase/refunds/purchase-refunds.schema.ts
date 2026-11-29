import * as v from "valibot";
import { REFUND_METHODS } from "../../sales/refunds/refunds.schema";

// REQ-030 手順4b: 仕入先からの返金。元の伝票は、単体支払(未紐づけ)か、合計がマイナスの支払
export const SUPPLIER_REFUND_SOURCE_TYPES = ["CASH_DISBURSEMENT", "PAYMENT"] as const;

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
