// 単体入金の入力・応答の定義は packages/shared/src/sales/cash-receipts.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・service・refunds)を変えないための再公開。
export {
  CASH_RECEIPT_METHODS,
  SearchCashReceiptsQuerySchema,
  RegisterCashReceiptSchema,
  LinkCashReceiptSchema,
  cashReceiptRecordSchema,
  cashReceiptListResponseSchema,
  registerCashReceiptResponseSchema,
  deleteCashReceiptResponseSchema,
} from "shared/sales/cash-receipts";
export type {
  SearchCashReceiptsQuery,
  RegisterCashReceiptPayload,
  LinkCashReceiptPayload,
  CashReceiptRecordRow,
} from "shared/sales/cash-receipts";
