import * as v from "valibot";

// REQ-030 手順3b: 単体支払(支払を介さない支払)。単体入金(sales/cash-receipts)と同じ形
export const CASH_DISBURSEMENT_METHODS = ["BANK_TRANSFER", "CASH", "OTHER"] as const;

export const SearchCashDisbursementsQuerySchema = v.object({
  partnerId: v.optional(v.string()),
  // UNLINKED(未紐づけ) / LINKED(支払に紐づけ済み) / all
  status: v.optional(v.picklist(["UNLINKED", "LINKED", "all"])),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
});
export type SearchCashDisbursementsQuery = v.InferOutput<typeof SearchCashDisbursementsQuerySchema>;

export const RegisterCashDisbursementSchema = v.object({
  partnerId: v.pipe(v.string(), v.minLength(1, "取引先は必須です")),
  disbursementDate: v.pipe(v.string(), v.minLength(1, "支払日は必須です")),
  amount: v.pipe(v.number("金額は数値で指定してください"), v.integer("金額は整数で指定してください"), v.minValue(1, "金額は1円以上で指定してください")),
  method: v.optional(v.picklist(CASH_DISBURSEMENT_METHODS), "BANK_TRANSFER"),
  memo: v.optional(v.nullable(v.string())),
});
export type RegisterCashDisbursementPayload = v.InferOutput<typeof RegisterCashDisbursementSchema>;

export const LinkCashDisbursementSchema = v.object({
  paymentHeaderId: v.pipe(v.string(), v.minLength(1, "紐づけ先の支払は必須です")),
});
export type LinkCashDisbursementPayload = v.InferOutput<typeof LinkCashDisbursementSchema>;
