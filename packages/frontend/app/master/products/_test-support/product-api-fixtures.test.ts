import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { productListResponseSchema, productRecordSchema } from "shared/master/products";
import { productRecordFixture, productListFixture } from "./product-api-fixtures";

// 品目マスタのフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("品目マスタの API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("productRecordFixture は productRecordSchema に合う", () => {
    const record = productRecordFixture({ id: "ITEM-1", name: "品目A", status: "active" });
    expect(v.safeParse(productRecordSchema, record).success).toBe(true);
  });

  it("productListFixture は productListResponseSchema に合う(0件・複数件)", () => {
    expect(v.safeParse(productListResponseSchema, productListFixture([])).success).toBe(true);
    const list = productListFixture([
      { id: "ITEM-1", name: "品目A", status: "active" },
      { id: "ITEM-2", name: "仮登録品目", status: "temporary" },
    ]);
    expect(v.safeParse(productListResponseSchema, list).success).toBe(true);
  });

  it("単価・添付ファイルが無い古い形は、定義に合わないと判定される", () => {
    expect(v.safeParse(productRecordSchema, { id: "ITEM-1", name: "品目A", status: "active" }).success).toBe(false);
  });
});
