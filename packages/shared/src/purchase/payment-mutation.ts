import * as v from "valibot";

// 支払(purchase payment)の書き込み API の応答(TSK-019 段階D)。2xx の応答だけを検査する

// ファームバンキング振込データの作成前の確認(件数・合計金額・変換警告・明細)
export const firmBankingPreviewResponseSchema = v.object({
  recordCount: v.number(),
  totalAmount: v.number(),
  warnings: v.array(v.string()),
  lines: v.array(
    v.object({
      partnerId: v.string(),
      amount: v.number(),
    }),
  ),
});

// 支払の新規登録(支払確定)の応答: 作成した支払の ID
export const paymentCreateResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  id: v.string(),
});

// 支払消込の記録の応答。承認機能が有効な時は承認待ち(approvalPending)のみを返す
export const paymentDisbursementRecordResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  reconciledAmount: v.number(),
  reconciliationStatus: v.string(),
  approvalPending: v.optional(v.literal(true)),
  excessAmount: v.optional(v.number()),
  excessCashDisbursementId: v.optional(v.nullable(v.string())),
});

// 支払消込の取消の応答。承認機能が有効な時は承認待ち(approvalPending)のみを返す
export const paymentDisbursementCancelResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  approvalPending: v.optional(v.literal(true)),
  reconciledAmount: v.optional(v.number()),
  reconciliationStatus: v.optional(v.string()),
});
