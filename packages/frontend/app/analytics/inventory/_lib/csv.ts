// 表に出している内容を、そのまま CSV にする(画面の表の列・行と同じ。サーバーへは取りに行かない)

export type CsvCell = string | number | null | undefined;

function escapeCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) return "";
  const text = String(cell);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 見出しと行から CSV の文字列を作る(改行は CRLF) */
export function toCsvText(headers: string[], rows: CsvCell[][]): string {
  return [headers, ...rows].map((row) => row.map(escapeCell).join(",")).join("\r\n");
}

/** CSV をファイルとして保存する(Excel で文字化けしないよう BOM を付ける) */
export function downloadCsv(fileName: string, csvText: string): void {
  const blob = new Blob(["﻿", csvText], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
