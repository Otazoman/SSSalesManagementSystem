import * as v from "valibot";
import { itemStructureRecordSchema, type ItemStructureRecord } from "shared/master/item-structures";

// 品目構成(BOM)のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/item-structures.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する)。

/** GET /api/item-structures の1件分(子品目の名称・単価・積算を含む)。itemStructureRecordSchema に合わなければ例外 */
export function structureRecordFixture(overrides: Partial<ItemStructureRecord> = {}): ItemStructureRecord {
  const record: ItemStructureRecord = {
    id: "STR-1",
    parentItemId: "ITEM-PARENT",
    parentItemName: "完成品A",
    childItemId: "ITEM-CHILD",
    childItemName: "部品B",
    childItemStatus: "active",
    quantityRequired: 2,
    revision: "1.0",
    validFrom: "2026-01-01",
    validTo: null,
    memo: null,
    childUnitPrice: 100,
    subTotalCost: 200,
    status: "active",
    ...overrides,
  };
  v.parse(itemStructureRecordSchema, record);
  return record;
}
