// 品目構成(BOM)の入力チェック・応答の定義は packages/shared/src/master/item-structures.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  ItemStructureStatusSchema,
  GetItemStructuresQuerySchema,
  RegisterItemStructureBodySchema,
  IdParamSchema,
  itemStructureRecordSchema,
  itemStructureListResponseSchema,
  registerItemStructureResponseSchema,
  itemStructureMessageResponseSchema,
  itemStructureActiveParentsResponseSchema,
} from "shared/master/item-structures";
export type {
  ItemStructureStatus,
  GetItemStructuresQuery,
  RegisterItemStructureInput,
  ItemStructureRecordRow,
} from "shared/master/item-structures";
