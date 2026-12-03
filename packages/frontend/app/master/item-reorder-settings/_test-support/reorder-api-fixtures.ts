import * as v from "valibot";
import { itemReorderSettingListResponseSchema, itemReorderSettingRecordSchema, type ItemReorderSettingRecord } from "shared/master/item-reorder-settings";

// 発注点/安全在庫マスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/item-reorder-settings.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する)。

/** GET /api/item-reorder-settings の1件分。itemReorderSettingRecordSchema に合わなければ例外 */
export function reorderSettingRecordFixture(
  fields: Partial<ItemReorderSettingRecord> & Pick<ItemReorderSettingRecord, "id" | "itemId" | "warehouseId">,
): ItemReorderSettingRecord {
  const record: ItemReorderSettingRecord = {
    itemName: "品目A",
    baseUnitCode: "PCS",
    taxCategoryCode: "TAX_10",
    warehouseName: "本社倉庫",
    reorderPoint: 10,
    safetyStock: 20,
    memo: null,
    status: "active",
    ...fields,
  };
  v.parse(itemReorderSettingRecordSchema, record);
  return record;
}

/** GET /api/item-reorder-settings の応答(配列)。itemReorderSettingListResponseSchema に合わなければ例外 */
export function reorderSettingListFixture(
  items: Array<Partial<ItemReorderSettingRecord> & Pick<ItemReorderSettingRecord, "id" | "itemId" | "warehouseId">>,
): ItemReorderSettingRecord[] {
  const body = items.map((item) => reorderSettingRecordFixture(item));
  v.parse(itemReorderSettingListResponseSchema, body);
  return body;
}
