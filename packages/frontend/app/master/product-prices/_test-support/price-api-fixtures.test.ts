import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { productPriceListResponseSchema, productPriceRecordSchema } from "shared/master/product-prices";
import { priceRecordFixture, priceListFixture } from "./price-api-fixtures";

// 特値・単価マスタのフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("特値・単価マスタの API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("priceRecordFixture は productPriceRecordSchema に合う", () => {
    const record = priceRecordFixture({ id: "PRICE-1", itemId: "ITEM-1", priceType: "SALES", unitPrice: 100, unitCode: "KG", status: "active" });
    expect(v.safeParse(productPriceRecordSchema, record).success).toBe(true);
  });

  it("priceListFixture は productPriceListResponseSchema に合う(0件・複数件)", () => {
    expect(v.safeParse(productPriceListResponseSchema, priceListFixture([])).success).toBe(true);
    const list = priceListFixture([
      { id: "PRICE-1", itemId: "ITEM-1", priceType: "SALES", unitPrice: 100, unitCode: "KG", status: "active" },
      { id: "PRICE-2", itemId: "ITEM-1", priceType: "PURCHASE", unitPrice: 50, unitCode: "KG", status: "suspended" },
    ]);
    expect(v.safeParse(productPriceListResponseSchema, list).success).toBe(true);
  });

  it("監査列が無い古い形は、定義に合わないと判定される", () => {
    expect(
      v.safeParse(productPriceRecordSchema, { id: "PRICE-1", itemId: "ITEM-1", priceType: "SALES", partnerId: null, minQuantity: 1, unitPrice: 100, unitCode: "KG", status: "active" }).success,
    ).toBe(false);
  });
});
