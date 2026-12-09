import { parseCsv } from "./csv-parser";

// CSV取込の共通の骨組み(販売・購買の伝票の取込で、同じ形で書かれていた部分)。
// 1行目はヘッダー行、2行目以降がデータ行。データ行が無い時は null を返し、呼び出し側が「有効なデータがない」の応答を返す。
// 伝票ごとの行の振り分け・検証・書き込みは、機能ごとの service に残す。

/** CSVテキストを行の配列にパースする。先頭がヘッダー行。データ行が無い(ヘッダーのみ・空)時は null */
export function parseCsvImportLines(csvText: string): string[][] | null {
  const lines = parseCsv(csvText);
  return lines.length <= 1 ? null : lines;
}

/** ヘッダー行から列名を探す関数を作る。列名は小文字・前後の空白を除いて比べる。無い列は -1 */
export function createCsvColumnFinder(headerRow: string[]): (keys: string[]) => number {
  const headers = headerRow.map((h) => h.toLowerCase().trim());
  return (keys: string[]) => headers.findIndex((h) => keys.map((k) => k.toLowerCase()).includes(h));
}

/** 行の指定列の値を前後の空白を除いて返す。列が無い・空欄の時は null */
export function readCsvCell(cols: string[], idx: number): string | null {
  if (idx === -1 || idx >= cols.length) return null;
  const trimmed = cols[idx].trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * データ行(1行目のヘッダーを除く)のファイル上の行番号を返す(ヘッダー行=1行目)。
 * parseCsvImportLines と同じく空行は数えない。戻り値の i 番目は、parseCsvImportLines の結果の i 番目の行に対応する。
 */
export function csvImportLineNumbers(csvText: string): number[] {
  const lineNumbers: number[] = [];
  csvText
    .replace(/^﻿/, "")
    .split(/\r\n|\r|\n/)
    .forEach((line, index) => {
      if (line.trim() !== "") lineNumbers.push(index + 1);
    });
  return lineNumbers;
}

/** 伝票の取込で、項目が空の行の情報(伝票ID・空かどうか・ファイル上の行番号) */
export interface CsvDocumentRow {
  id: string;
  missing: boolean;
  lineNo: number;
}

/**
 * 項目が空の行が1行でもある伝票を集める。伝票は id で束ね、伝票ごとに空だった行の行番号を返す(伝票の出現順)。
 * 戻り値に入った伝票は、取込では伝票ごと飛ばす(同じ id の他の行も取り込まない)。id が空・"id"(ヘッダーの繰り返し)の行は対象外。
 */
export function collectCsvDocumentsMissingField(rows: readonly CsvDocumentRow[]): Map<string, number[]> {
  const skipped = new Map<string, number[]>();
  for (const row of rows) {
    if (row.id === "" || row.id === "id" || !row.missing) continue;
    skipped.set(row.id, [...(skipped.get(row.id) ?? []), row.lineNo]);
  }
  return skipped;
}

/**
 * 飛ばした伝票の報告文。伝票ごとに「行番号(伝票ID)」を並べる。飛ばしが無ければ空文字。
 * 例: 「取引先が空のため取り込まなかった行: 3行目(Q-0001)、5行目(Q-0002)」
 */
export function csvSkippedDocumentsNotice(reason: string, skipped: ReadonlyMap<string, readonly number[]>): string {
  if (skipped.size === 0) return "";
  const items = [...skipped].map(([id, lineNos]) => `${lineNos.map((n) => `${n}行目`).join("・")}(${id})`);
  return `${reason}のため取り込まなかった行: ${items.join("、")}`;
}

/** 完了メッセージの後ろに報告文を付ける(報告文が空なら何も付けない) */
export function appendCsvNotice(message: string, notice: string): string {
  if (notice === "") return message;
  return message.endsWith("。") ? `${message}${notice}` : `${message}。${notice}`;
}
