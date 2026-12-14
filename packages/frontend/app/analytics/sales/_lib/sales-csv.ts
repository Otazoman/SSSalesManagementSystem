import type { SalesAnalyticsResponse, SalesGroupBy } from "shared/analytics/sales";
import { SALES_GROUP_BY_LABELS } from "shared/analytics/sales";

// 画面の結果をそのまま CSV にする(集計済みの行だけなので、画面で行う)。上限を超える時はダウンロードしない
export const SALES_CSV_ROW_LIMIT = 10000;

// CSV の1項目(カンマ・引用符・改行を含む時は引用符で囲む)
function csvField(value: string | number | null): string {
  if (value === null) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function ratioText(ratio: number | null): string {
  return ratio === null ? "" : (ratio * 100).toFixed(1);
}

/** 集計結果の CSV(Excel で文字化けしないよう UTF-8 の BOM を付ける) */
export function salesResultCsv(result: SalesAnalyticsResponse): string {
  const header = [
    "コード",
    SALES_GROUP_BY_LABELS[result.groupBy as SalesGroupBy],
    "売上",
    "返品",
    "値引",
    "訂正",
    "純売上",
    "件数",
    "原価",
    "粗利",
    "粗利率(%)",
    "原価不明の売上",
    "原価不明の件数",
    ...(result.compare ? ["前年の純売上", "増減率(%)"] : []),
  ];
  const toLine = (key: string | null, name: string | null, r: SalesAnalyticsResponse["totals"]) =>
    [
      key,
      name,
      r.sales,
      r.returns,
      r.discounts,
      r.corrections,
      r.netSales,
      r.count,
      r.cost,
      r.grossProfit,
      ratioText(r.grossMargin),
      r.costUnknownSales,
      r.costUnknownCount,
      ...(result.compare ? [r.previousNetSales, ratioText(r.changeRate)] : []),
    ]
      .map(csvField)
      .join(",");

  const lines = [
    header.map(csvField).join(","),
    ...result.rows.map((row) => toLine(row.key, row.name, row)),
    toLine(null, "合計", result.totals),
  ];
  return `﻿${lines.join("\r\n")}\r\n`;
}
