import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { itemReorderSettingListResponseSchema, itemReorderSettingRecordSchema } from "shared/master/item-reorder-settings";
import { reorderSettingRecordFixture, reorderSettingListFixture } from "./reorder-api-fixtures";

// 発注点/安全在庫マスタのフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("発注点/安全在庫マスタの API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("reorderSettingRecordFixture は itemReorderSettingRecordSchema に合う", () => {
    expect(v.safeParse(itemReorderSettingRecordSchema, reorderSettingRecordFixture({ id: "SET-1", itemId: "ITEM-1", warehouseId: "WH-1" })).success).toBe(true);
  });

  it("reorderSettingListFixture は itemReorderSettingListResponseSchema に合う(0件・複数件)", () => {
    expect(v.safeParse(itemReorderSettingListResponseSchema, reorderSettingListFixture([])).success).toBe(true);
    const list = reorderSettingListFixture([
      { id: "SET-1", itemId: "ITEM-1", warehouseId: "WH-1" },
      { id: "SET-2", itemId: "ITEM-2", warehouseId: "WH-2", status: "temporary" },
    ]);
    expect(v.safeParse(itemReorderSettingListResponseSchema, list).success).toBe(true);
  });

  it("status が無い古い形は、定義に合わないと判定される", () => {
    const withoutStatus: Partial<ReturnType<typeof reorderSettingRecordFixture>> = reorderSettingRecordFixture({
      id: "SET-1",
      itemId: "ITEM-1",
      warehouseId: "WH-1",
    });
    delete withoutStatus.status;
    expect(v.safeParse(itemReorderSettingRecordSchema, withoutStatus).success).toBe(false);
  });
});
