// 売上計上書の入力・応答の定義は packages/shared/src/sales/invoices.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・service・adapter 等)を変えないための再公開。
export {
  SearchSalesInvoicesQuerySchema,
  SalesInvoiceItemSchema,
  SalesInvoiceAttachmentInputSchema,
  SalesInvoicePayloadSchema,
  RequestDownloadOtpSchema,
  VerifyDownloadOtpSchema,
  BulkSendEmailSchema,
  SingleSendEmailSchema,
  salesInvoiceRecordSchema,
  salesInvoiceListResponseSchema,
  salesInvoiceDetailSchema,
} from "shared/sales/invoices";
export type {
  SearchSalesInvoicesQuery,
  SalesInvoicePayload,
  BulkSendEmailInput,
  RequestDownloadOtpInput,
  VerifyDownloadOtpInput,
  SalesInvoiceRecordRow,
} from "shared/sales/invoices";
