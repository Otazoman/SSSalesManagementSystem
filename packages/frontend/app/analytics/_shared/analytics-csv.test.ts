import { describe, it, expect } from "vitest";
import { analyticsResultCsv } from "./analytics-csv";
import { csvCellValue, formatCell, type AnalyticsColumn } from "./analytics-columns";

interface Amounts {
  amount: number;
  changeRate: number | null;
}

const columns: AnalyticsColumn<Amounts>[] = [
  { label: "金額", kind: "number", value: (a) => a.amount },
  { label: "増減率", kind: "signedPercent", value: (a) => a.changeRate },
];

describe("analyticsResultCsv", () => {
  it("見出し・行・合計を列の定義どおりに書き、BOM と改行を付ける", () => {
    const csv = analyticsResultCsv<Amounts>({
      groupHeader: "取引先別",
      columns,
      rows: [{ key: "P-1", name: "得意先, A", amount: 1200, changeRate: 0.25 }],
      totals: { amount: 1200, changeRate: null },
    });
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    const lines = csv.slice(1).trimEnd().split("\r\n");
    expect(lines).toEqual([
      "コード,取引先別,金額,増減率",
      'P-1,"得意先, A",1200,25.0',
      ",合計,1200,",
    ]);
  });
});

describe("表示の書式", () => {
  it("null は「-」、比率は % の 1 桁、増加は + を付ける", () => {
    expect(formatCell(columns[0], null)).toBe("-");
    expect(formatCell(columns[0], 12000)).toBe("12,000");
    expect(formatCell(columns[1], 0.25)).toBe("+25.0%");
    expect(formatCell(columns[1], -0.1)).toBe("-10.0%");
    expect(formatCell(columns[1], 0)).toBe("0.0%");
  });

  it("CSV の比率は % の数字だけ、null は空", () => {
    expect(csvCellValue(columns[1], 0.25)).toBe("25.0");
    expect(csvCellValue(columns[1], null)).toBeNull();
    expect(csvCellValue(columns[0], 5)).toBe(5);
  });
});
