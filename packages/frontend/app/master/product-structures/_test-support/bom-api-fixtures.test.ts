import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { itemStructureRecordSchema, itemStructureListResponseSchema } from "shared/master/item-structures";
import { structureRecordFixture } from "./bom-api-fixtures";

// 品目構成(BOM)のフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("品目構成(BOM)の API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("structureRecordFixture は itemStructureRecordSchema に合う(期限あり・無し)", () => {
    expect(v.safeParse(itemStructureRecordSchema, structureRecordFixture()).success).toBe(true);
    expect(v.safeParse(itemStructureRecordSchema, structureRecordFixture({ validTo: "2030-01-01", status: "suspended" })).success).toBe(true);
  });

  it("一覧の応答(配列)として itemStructureListResponseSchema に合う", () => {
    expect(v.safeParse(itemStructureListResponseSchema, [structureRecordFixture()]).success).toBe(true);
  });
});
