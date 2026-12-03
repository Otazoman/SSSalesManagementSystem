// 入力チェックと応答の定義は packages/shared/src/master/partner-delivery-destinations.ts に1か所だけ置く
// (API の説明書・backend の入力チェック・service/repository の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  partnerDeliveryDestinationsQuerySchema as querySchema,
  createPartnerDeliveryDestinationSchema,
  updatePartnerDeliveryDestinationSchema,
  partnerDeliveryDestinationRecordSchema,
  partnerDeliveryDestinationListResponseSchema,
  registerPartnerDeliveryDestinationResponseSchema,
} from "shared/master/partner-delivery-destinations";
export type {
  CreatePartnerDeliveryDestinationInput,
  UpdatePartnerDeliveryDestinationInput,
  PartnerDeliveryDestinationQuery as QueryInput,
} from "shared/master/partner-delivery-destinations";
