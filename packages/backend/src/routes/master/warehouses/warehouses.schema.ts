// 倉庫マスタの入力チェック・応答の定義は packages/shared/src/master/warehouses.ts に1か所だけ置く
// (API の説明書(/api/openapi.json)・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・service)を変えないための再公開。
export {
  warehouseUpsertSchema,
  bulkRegisterSchema,
  warehouseListQuerySchema,
  warehouseAttachmentSchema,
  warehouseAvailableDaySchema,
  warehouseRecordSchema,
  warehouseListResponseSchema,
  registerWarehouseResponseSchema,
} from "shared/master/warehouses";
export type { WarehouseUpsertInput, BulkRegisterInput, WarehouseListQuery } from "shared/master/warehouses";
