import { parseCsv } from "../../../platform/csv/csv-parser";
import { BadRequestError } from "../../../platform/http/http-error";

// 期首の単価の CSV(取込・出力の形)。見出し: itemId(品目コード)・unitCost(単価)。
// 出力の列 itemName・source・updatedAt は取込では読まない(そのまま取込み直せる形にするため残している)。
// 取込は全行を確かめてから行う。1行でも不正なら何も登録しない(エラーは「N行目: …」の形で返す)

export const OPENING_COST_CSV_HEADERS = ["itemId", "itemName", "unitCost", "source", "updatedAt"] as const;

export interface OpeningCostCsvRow {
  itemId: string;
  unitCost: number;
}

/** 1回の取込で書き込む行数の上限(取込は json_each の文に分けて書くため、文の数の上限に収まるように決める) */
export const MAX_OPENING_COST_CSV_ROWS = 20000;

/**
 * CSV の文字列を、取込める行(品目コード・単価)に変換する。
 * 不正な行があれば BadRequestError(行番号つきのメッセージを改行で連ねたもの)を投げる。
 * activeItemIds は品目マスタの品目(サービス品目を除く)の ID。
 */
export function parseOpeningCostCsv(csvText: string, activeItemIds: ReadonlySet<string>): OpeningCostCsvRow[] {
  const lines = parseCsv(csvText.replace(/^﻿/, ""));
  if (lines.length <= 1) throw new BadRequestError("CSVにデータ行がありません");

  const headers = lines[0].map((h) => h.trim());
  const missing = ["itemId", "unitCost"].filter((h) => !headers.includes(h));
  if (missing.length > 0) {
    throw new BadRequestError(`CSVのヘッダーに ${missing.join("・")} がありません`);
  }
  const idxItemId = headers.indexOf("itemId");
  const idxUnitCost = headers.indexOf("unitCost");

  const dataLines = lines.slice(1).filter((cols) => cols.some((c) => c.trim() !== ""));
  if (dataLines.length === 0) throw new BadRequestError("CSVにデータ行がありません");
  if (dataLines.length > MAX_OPENING_COST_CSV_ROWS) {
    throw new BadRequestError(`CSVの行数が多すぎます(${MAX_OPENING_COST_CSV_ROWS}行まで)`);
  }

  const rows: OpeningCostCsvRow[] = [];
  const errors: string[] = [];
  const firstLineOf = new Map<string, number>();

  lines.slice(1).forEach((cols, i) => {
    if (!cols.some((c) => c.trim() !== "")) return;
    const lineNo = i + 2;
    const itemId = (cols[idxItemId] ?? "").trim();
    const unitText = (cols[idxUnitCost] ?? "").trim();

    if (itemId === "") {
      errors.push(`${lineNo}行目: itemId(品目コード)を入力してください`);
      return;
    }
    if (!activeItemIds.has(itemId)) {
      errors.push(`${lineNo}行目: 品目コード ${itemId} の品目が無いか、サービス品目です`);
      return;
    }
    const unitCost = unitText === "" ? NaN : Number(unitText);
    if (!Number.isFinite(unitCost) || unitCost < 0) {
      errors.push(`${lineNo}行目: unitCost(単価)は0以上の数値で入力してください`);
      return;
    }
    const first = firstLineOf.get(itemId);
    if (first !== undefined) {
      errors.push(`${lineNo}行目: 品目コード ${itemId} は${first}行目と重複しています`);
      return;
    }
    firstLineOf.set(itemId, lineNo);
    rows.push({ itemId, unitCost });
  });

  if (errors.length > 0) throw new BadRequestError(errors.join("\n"));
  return rows;
}
