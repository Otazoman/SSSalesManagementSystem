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
