// 入庫の入力チェック・応答の定義は packages/shared/src/inventory/receipts.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  inspectionStatusSchema,
  receiptItemInputSchema,
  createReceiptSchema,
  GetReceiptsQuerySchema,
  bulkRegisterReceiptSchema,
  RequestAcceptanceInspectionDownloadOtpSchema,
  VerifyAcceptanceInspectionDownloadOtpSchema,
  BulkSendAcceptanceInspectionEmailSchema,
  SingleSendAcceptanceInspectionEmailSchema,
  receiptHeaderRecordSchema,
  receiptItemRecordSchema,
  receiptAttachmentRecordSchema,
  receiptListResponseSchema,
  receiptDetailResponseSchema,
  receiptSubmitResponseSchema,
} from "shared/inventory/receipts";
export type {
  ReceiptItemInput,
  CreateReceiptInput,
  GetReceiptsQuery,
  BulkRegisterReceiptInput,
  RequestAcceptanceInspectionDownloadOtpInput,
  VerifyAcceptanceInspectionDownloadOtpInput,
  BulkSendAcceptanceInspectionEmailInput,
  SingleSendAcceptanceInspectionEmailInput,
} from "shared/inventory/receipts";
