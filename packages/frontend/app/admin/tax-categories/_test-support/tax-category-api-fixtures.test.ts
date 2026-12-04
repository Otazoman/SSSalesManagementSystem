import { describe, it, expect } from "vitest";
import * as v from "valibot";
import {
  taxCategoryListResponseSchema,
  taxCategoryMessageResponseSchema,
  taxCategoryRecordSchema,
} from "shared/master/tax-categories";
import {
  taxCategoryRecordFixture,
  taxCategoryListFixture,
  taxCategoryMessageFixture,
} from "./tax-category-api-fixtures";

// 消費税区分マスタのフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("消費税区分マスタの API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("taxCategoryRecordFixture は taxCategoryRecordSchema に合う(日付は省略時 null)", () => {
    const record = taxCategoryRecordFixture({ code: "TAX_10", name: "10%標準税率", taxType: "STANDARD", taxRate: 0.1 });
    expect(record.validFrom).toBeNull();
    expect(v.safeParse(taxCategoryRecordSchema, record).success).toBe(true);
  });

  it("taxCategoryListFixture は taxCategoryListResponseSchema に合う(0件・複数件)", () => {
    expect(v.safeParse(taxCategoryListResponseSchema, taxCategoryListFixture([])).success).toBe(true);
    const list = taxCategoryListFixture([
      { code: "TAX_10", name: "10%標準税率", taxType: "STANDARD", taxRate: 0.1 },
      { code: "TAX_EXEMPT", name: "非課税", taxType: "EXEMPT", taxRate: 0 },
    ]);
    expect(v.safeParse(taxCategoryListResponseSchema, list).success).toBe(true);
  });

  it("taxCategoryMessageFixture は taxCategoryMessageResponseSchema に合う", () => {
    expect(v.safeParse(taxCategoryMessageResponseSchema, taxCategoryMessageFixture("消費税区分を保存しました")).success).toBe(true);
  });

  it("日付の型が違う(数値)古い形は、定義に合わないと判定される", () => {
    expect(
      v.safeParse(taxCategoryRecordSchema, { code: "TAX_10", name: "税", taxType: "STANDARD", taxRate: 0.1, validFrom: 0, validTo: null }).success,
    ).toBe(false);
  });
});
