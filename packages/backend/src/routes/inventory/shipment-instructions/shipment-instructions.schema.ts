// 出荷指示の入力チェック・応答の定義は packages/shared/src/inventory/shipment-instructions.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  shipmentInstructionItemInputSchema,
  createShipmentInstructionSchema,
  GetShipmentInstructionsQuerySchema,
  VerifyInstructionDownloadOtpSchema,
  shipmentInstructionHeaderRecordSchema,
  shipmentInstructionItemRecordSchema,
  shipmentInstructionListResponseSchema,
  shipmentInstructionDetailResponseSchema,
  shipmentInstructionSubmitResponseSchema,
} from "shared/inventory/shipment-instructions";
export type {
  ShipmentInstructionItemInput,
  CreateShipmentInstructionInput,
  GetShipmentInstructionsQuery,
  VerifyInstructionDownloadOtpInput,
} from "shared/inventory/shipment-instructions";
