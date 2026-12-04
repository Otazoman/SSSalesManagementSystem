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

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す(units.ts と同じ作り)
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 単体支払1件(DB の cash_disbursements 行。監査列を含む)
export const cashDisbursementRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  disbursementDate: jsonDateTime,
  amount: v.number(),
  method: v.picklist(CASH_DISBURSEMENT_METHODS),
  memo: v.nullable(v.string()),
  // UNLINKED(未紐づけ) / LINKED(支払に紐づけ済み)
  status: v.picklist(["UNLINKED", "LINKED"]),
  paymentHeaderId: v.nullable(v.string()),
  linkedAt: v.nullable(jsonDateTime),
  // 承認の状態(PENDING=申請中、APPROVED=承認済、REMANDED=差戻し)
  approvalStatus: v.picklist(["PENDING", "APPROVED", "REMANDED"]),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧(GET /api/purchase-cash-disbursements): 支払日の新しい順。返金してもらった額(refundedAmount)を添える
export const cashDisbursementListResponseSchema = v.array(
  v.object({
    ...cashDisbursementRecordSchema.entries,
    refundedAmount: v.number(),
  }),
);

// 登録の応答(POST /api/purchase-cash-disbursements/register)。承認が有効な時は journalPosted を返さない
export const registerCashDisbursementResponseSchema = v.object({
  success: v.boolean(),
  id: v.string(),
  message: v.string(),
  journalPosted: v.optional(v.boolean()),
});

export type CashDisbursementRecord = v.InferInput<typeof cashDisbursementRecordSchema>;
/** backend の service が返す単体支払1件(DB の行。日時は Date) */
export type CashDisbursementRecordRow = v.InferOutput<typeof cashDisbursementRecordSchema>;

// 単体支払の支払への紐づけ(消込)の応答。承認待ちの時は approvalPending、仕訳を作れた時は journalPosted つき(TSK-019 段階D)
export const cashDisbursementLinkResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  reconciledAmount: v.number(),
  reconciliationStatus: v.string(),
  excessAmount: v.optional(v.number()),
  excessCashDisbursementId: v.optional(v.nullable(v.string())),
  approvalPending: v.optional(v.literal(true)),
  journalPosted: v.optional(v.boolean()),
});
