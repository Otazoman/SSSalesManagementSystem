// 入荷指示の入力チェック・応答の定義は packages/shared/src/inventory/receipt-instructions.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  receiptInstructionItemInputSchema,
  createReceiptInstructionSchema,
  GetReceiptInstructionsQuerySchema,
  VerifyInstructionDownloadOtpSchema,
  receiptInstructionHeaderRecordSchema,
  receiptInstructionItemRecordSchema,
  receiptInstructionListResponseSchema,
  receiptInstructionDetailResponseSchema,
  receiptInstructionSubmitResponseSchema,
} from "shared/inventory/receipt-instructions";
export type {
  ReceiptInstructionItemInput,
  CreateReceiptInstructionInput,
  GetReceiptInstructionsQuery,
  VerifyInstructionDownloadOtpInput,
} from "shared/inventory/receipt-instructions";
