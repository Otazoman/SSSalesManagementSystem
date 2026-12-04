import { describe, it, expect } from "vitest";
import {
  computeDiscountTotal,
  computeGrossSubTotal,
  computeTaxBreakdown,
  computeTaxTotal,
} from "./compute-document-amounts";

const taxCategories = [
  { code: "STD", taxRate: 0.1 },
  { code: "RED", taxRate: 0.08 },
  { code: "EXEMPT", taxRate: 0 },
];

describe("compute-document-amounts", () => {
  it("値引き行(マイナスの明細)と通常の明細を分けて合計する", () => {
    const lines = [
      { quantity: 2, unitPrice: 1000 },
      { quantity: 1, unitPrice: -300 },
      { quantity: 3, unitPrice: 0 },
    ];
    expect(computeGrossSubTotal(lines)).toBe(2000);
    expect(computeDiscountTotal(lines)).toBe(-300);
  });

  it("税率ごとに税抜金額を集計し、税率ごとに1回端数処理する", () => {
    const lines = [
      { quantity: 1, unitPrice: 1005, taxCategoryCode: "STD" },
      { quantity: 1, unitPrice: 1005, taxCategoryCode: "STD" },
      { quantity: 1, unitPrice: 1000, taxCategoryCode: "RED" },
      { quantity: 1, unitPrice: 500, taxCategoryCode: "EXEMPT" },
      { quantity: 1, unitPrice: 100, taxCategoryCode: null },
    ];
    const breakdown = computeTaxBreakdown(lines, taxCategories, "floor");
    expect(breakdown.rate10).toEqual({ excl: 2110, tax: 211 });
    expect(breakdown.rate8).toEqual({ excl: 1000, tax: 80 });
    expect(breakdown.rate0).toEqual({ excl: 500, tax: 0 });
    expect(computeTaxTotal(breakdown)).toBe(291);
  });

  it("未知の税区分は10%扱い、丸め方法は引数どおり", () => {
    const lines = [{ quantity: 1, unitPrice: 1005, taxCategoryCode: "UNKNOWN" }];
    expect(computeTaxBreakdown(lines, taxCategories, "round").rate10.tax).toBe(101);
    expect(computeTaxBreakdown(lines, taxCategories, "ceil").rate10.tax).toBe(101);
  });

  it("明細が無ければすべて0", () => {
    const breakdown = computeTaxBreakdown([], taxCategories, "floor");
    expect(computeTaxTotal(breakdown)).toBe(0);
    expect(computeGrossSubTotal([])).toBe(0);
    expect(computeDiscountTotal([])).toBe(0);
  });
});
