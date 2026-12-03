// 出庫の入力チェック・応答の定義は packages/shared/src/inventory/shipments.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  shipmentItemInputSchema,
  createShipmentSchema,
  GetShipmentsQuerySchema,
  bulkRegisterShipmentSchema,
  VerifyDeliveryNoteDownloadOtpSchema,
  BulkSendDeliveryNoteEmailSchema,
  SingleSendDeliveryNoteEmailSchema,
  shipmentHeaderRecordSchema,
  shipmentItemRecordSchema,
  shipmentListResponseSchema,
  shipmentDetailResponseSchema,
  shipmentSubmitResponseSchema,
} from "shared/inventory/shipments";
export type {
  ShipmentItemInput,
  CreateShipmentInput,
  GetShipmentsQuery,
  BulkRegisterShipmentInput,
  VerifyDeliveryNoteDownloadOtpInput,
  BulkSendDeliveryNoteEmailInput,
  SingleSendDeliveryNoteEmailInput,
} from "shared/inventory/shipments";
