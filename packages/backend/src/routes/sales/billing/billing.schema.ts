// 請求の入力・応答の定義は packages/shared/src/sales/billing.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・service・cash-receipts 等)を変えないための再公開。
export {
  SearchBillingQuerySchema,
  ManualBillingItemSchema,
  CreateBillingPayloadSchema,
  PaymentReceiptPayloadSchema,
  SingleSendEmailSchema,
  BulkSendEmailSchema,
  RequestDownloadOtpSchema,
  VerifyDownloadOtpSchema,
  billingHeaderRecordSchema,
  billingListResponseSchema,
  billingDetailSchema,
} from "shared/sales/billing";
export type {
  SearchBillingQuery,
  CreateBillingPayload,
  PaymentReceiptPayload,
  BulkSendEmailInput,
  RequestDownloadOtpInput,
  VerifyDownloadOtpInput,
  BillingHeaderRecordRow,
} from "shared/sales/billing";
