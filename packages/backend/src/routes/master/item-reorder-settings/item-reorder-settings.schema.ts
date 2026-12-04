// 発注点/安全在庫マスタの入力チェック・応答の定義は packages/shared/src/master/item-reorder-settings.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  ItemReorderSettingPayloadSchema,
  ItemReorderSettingStatusSchema,
  itemReorderSettingRecordSchema,
  itemReorderSettingListResponseSchema,
  itemReorderLowStockCandidatesResponseSchema,
  registerItemReorderSettingResponseSchema,
  itemReorderSettingMessageResponseSchema,
} from "shared/master/item-reorder-settings";
export type { ItemReorderSettingPayload, ItemReorderSettingRecordRow } from "shared/master/item-reorder-settings";
