// 返金の入力・応答の定義は packages/shared/src/sales/refunds.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・service・purchase/refunds)を変えないための再公開。
export {
  REFUND_METHODS,
  CUSTOMER_REFUND_SOURCE_TYPES,
  SearchRefundsQuerySchema,
  RegisterRefundSchema,
  refundRecordSchema,
  refundListResponseSchema,
  registerRefundResponseSchema,
  deleteRefundResponseSchema,
} from "shared/sales/refunds";
export type { SearchRefundsQuery, RegisterRefundPayload, RefundRecordRow } from "shared/sales/refunds";
