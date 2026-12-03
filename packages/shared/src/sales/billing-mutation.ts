import * as v from "valibot";

// 請求(billing)の入金消込の書き込み API の応答(TSK-019 段階D)。2xx の応答だけを検査する
// (入金の記録・取消は、承認機能が有効な時は承認待ち(approvalPending)の応答になる)

// 入金消込の記録の応答(超過分は前受金として登録する。承認待ちの時は advanceAmount 0・advanceCashReceiptId null)
export const billingPaymentReceiptRecordResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  reconciledAmount: v.number(),
  reconciliationStatus: v.string(),
  advanceAmount: v.number(),
  advanceCashReceiptId: v.nullable(v.string()),
  approvalPending: v.optional(v.literal(true)),
});

// 入金消込の取消の応答(承認待ちの時は approvalPending のみ。削除・取消の完了時は消込の状態つき)
export const billingPaymentReceiptCancelResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  approvalPending: v.optional(v.literal(true)),
  reconciledAmount: v.optional(v.number()),
  reconciliationStatus: v.optional(v.string()),
});
