// 分析の結果の CSV(集計済みの行を、画面の列どおりに書く)。
import type { AnalyticsColumn } from "./analytics-columns";
import { csvCellValue } from "./analytics-columns";

/** CSV に出せる行数の上限。超える時はダウンロードしない */
export const ANALYTICS_CSV_ROW_LIMIT = 10000;

// CSV の1項目(カンマ・引用符・改行を含む時は引用符で囲む)
function csvField(value: string | number | null): string {
  if (value === null) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

interface AnalyticsCsvParams<A> {
  /** 集計の単位の見出し(例: 取引先別) */
  groupHeader: string;
  columns: AnalyticsColumn<A>[];
  rows: Array<A & { key: string | null; name: string }>;
  totals: A;
}

/** 集計結果の CSV(Excel で文字化けしないよう UTF-8 の BOM を付ける) */
export function analyticsResultCsv<A>({ groupHeader, columns, rows, totals }: AnalyticsCsvParams<A>): string {
  const toLine = (key: string | null, name: string, amounts: A) =>
    [key, name, ...columns.map((c) => csvCellValue(c, c.value(amounts)))].map(csvField).join(",");
  const lines = [
    ["コード", groupHeader, ...columns.map((c) => c.label)].map(csvField).join(","),
    ...rows.map((row) => toLine(row.key, row.name, row)),
    toLine(null, "合計", totals),
  ];
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** 文字の CSV をファイルとして保存する(ブラウザのダウンロード) */
export function downloadCsvText(text: string, fileName: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  window.URL.revokeObjectURL(url);
}
