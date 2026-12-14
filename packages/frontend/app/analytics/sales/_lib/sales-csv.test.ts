import { describe, it, expect } from "vitest";
import type { SalesAnalyticsResponse } from "shared/analytics/sales";
import { salesResultCsv } from "./sales-csv";

const totals = {
  sales: 800,
  returns: -200,
  discounts: 0,
  corrections: -30,
  netSales: 570,
  count: 3,
  cost: 375,
  grossProfit: 195,
  grossMargin: 0.342,
  costUnknownSales: 0,
  costUnknownCount: 0,
  previousNetSales: null,
  changeRate: null,
};

const base: SalesAnalyticsResponse = {
  groupBy: "partner",
  from: "2026-04-01",
  to: "2026-06-30",
  compare: false,
  previousFrom: null,
  previousTo: null,
  rows: [{ key: "P-1", name: '得意先, "A"', ...totals }],
  totals,
};

describe("売上の集計結果の CSV", () => {
  it("UTF-8 の BOM を付け、見出し・行・合計の順に出す(名称の , と \" は引用符で囲む)", () => {
    const csv = salesResultCsv(base);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split("\r\n").filter((l) => l !== "");
    expect(lines[0]).toBe("コード,取引先別,売上,返品,値引,訂正,純売上,件数,原価,粗利,粗利率(%),原価不明の売上,原価不明の件数");
    expect(lines[1]).toBe('P-1,"得意先, ""A""",800,-200,0,-30,570,3,375,195,34.2,0,0');
    expect(lines[2]).toBe(",合計,800,-200,0,-30,570,3,375,195,34.2,0,0");
  });

  it("前年と比べる時は、前年の純売上と増減率の列を足す。粗利率が無い時は空欄", () => {
    const csv = salesResultCsv({
      ...base,
      compare: true,
      previousFrom: "2025-04-01",
      previousTo: "2025-06-30",
      rows: [{ key: "P-1", name: "得意先A", ...totals, grossMargin: null, previousNetSales: 500, changeRate: 0.14 }],
      totals: { ...totals, previousNetSales: 500, changeRate: 0.14 },
    });
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0].endsWith(",前年の純売上,増減率(%)")).toBe(true);
    expect(lines[1]).toBe("P-1,得意先A,800,-200,0,-30,570,3,375,195,,0,0,500,14.0");
  });
});
