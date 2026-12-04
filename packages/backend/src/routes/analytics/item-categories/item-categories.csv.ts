// 品目の分類の CSV(分類・分類と品目の紐づけ)の組み立てと読み取り。画面の取込・出力と同じ形式(英語のヘッダー・BOM 付き)。
import { withBom, buildCsvContent, csvField } from "../../../platform/csv/csv-writer";
import { parseCsvRecords, type CsvRecord } from "../../../platform/csv/csv-parser";
import { ITEM_CATEGORY_CODE_MAX_LENGTH } from "shared/analytics/item-categories";

export const CATEGORY_CSV_HEADERS = ["code", "name", "sortOrder", "isActive", "memo"] as const;
export const ASSIGNMENT_CSV_HEADERS = ["categoryCode", "itemId"] as const;

/** 1行ずつの読み取り結果。省略された項目は undefined(既存の行は今の値を残す・新規は既定値) */
export interface ParsedCategoryRow {
  rowNo: number;
  code: string;
  name: string;
  sortOrder?: number;
  isActive?: boolean;
  /** メモの列がある時だけ値を持つ(空欄は null) */
  memo?: string | null;
}

export interface ParsedAssignmentRow {
  rowNo: number;
  categoryCode: string;
  itemId: string;
}

export interface ParseResult<T> {
  rows: T[];
  errors: string[];
}

/** 列の位置。ヘッダーに無い列は -1 */
function headerIndexes(record: CsvRecord | undefined, names: readonly string[]): { found: Record<string, number>; missing: string[] } {
  const headers = (record?.fields ?? []).map((h) => h.trim().replace(/^﻿/, ""));
  const found: Record<string, number> = {};
  for (const name of names) found[name] = headers.indexOf(name);
  const missing = names.filter((name) => found[name] === -1);
  return { found, missing };
}

export function buildCategoriesCsv(rows: { code: string; name: string; sortOrder: number; isActive: boolean; memo: string | null }[]): string {
  const lines = rows.map((r) =>
    [
      csvField(r.code),
      csvField(r.name),
      csvField(r.sortOrder),
      csvField(r.isActive ? "true" : "false"),
      csvField(r.memo ?? ""),
    ].join(","),
  );
  return withBom(buildCsvContent([...CATEGORY_CSV_HEADERS], lines, "\r\n"));
}

export function buildAssignmentsCsv(rows: { categoryCode: string; itemId: string }[]): string {
  const lines = rows.map((r) => [csvField(r.categoryCode), csvField(r.itemId)].join(","));
  return withBom(buildCsvContent([...ASSIGNMENT_CSV_HEADERS], lines, "\r\n"));
}

/** 取込のヘッダーに必要な列が無い時の文言(無ければ null) */
export function missingHeaderMessage(missing: string[]): string | null {
  return missing.length === 0 ? null : `CSVのヘッダーに ${missing.map((m) => `'${m}'`).join(", ")} が見つかりません`;
}

/** 分類の CSV を読む。行ごとの誤りは「N行目: …」にして全部集める(1件でも誤りがあれば取り込まない) */
export function parseCategoriesCsv(text: string): { missing: string[] } | ParseResult<ParsedCategoryRow> {
  const records = parseCsvRecords(text);
  const { found, missing } = headerIndexes(records[0], ["code", "name"]);
  if (missing.length > 0) return { missing };
  const optional = (name: string) => headerIndexes(records[0], [name]).found[name];
  const sortIdx = optional("sortOrder");
  const activeIdx = optional("isActive");
  const memoIdx = optional("memo");
  const codeIdx = found["code"];
  const nameIdx = found["name"];

  const rows: ParsedCategoryRow[] = [];
  const errors: string[] = [];
  const seen = new Map<string, number>();
  for (const record of records.slice(1)) {
    const cell = (idx: number) => (idx === -1 || idx >= record.fields.length ? "" : record.fields[idx].trim());
    const rowNo = record.line;
    const code = cell(codeIdx).toUpperCase();
    const name = cell(nameIdx);
    const sortText = cell(sortIdx);
    const activeText = cell(activeIdx);
    if (!code && !name && !sortText && !activeText && !cell(memoIdx)) continue;

    const rowErrors: string[] = [];
    if (!code) rowErrors.push("分類コードが空です");
    else if (code.length > ITEM_CATEGORY_CODE_MAX_LENGTH) rowErrors.push(`分類コードは${ITEM_CATEGORY_CODE_MAX_LENGTH}文字以内にしてください`);
    if (!name) rowErrors.push("分類名が空です");
    let sortOrder: number | undefined;
    if (sortText !== "") {
      if (/^\d+$/.test(sortText)) sortOrder = Number(sortText);
      else rowErrors.push("並び順は0以上の整数で指定してください");
    }
    let isActive: boolean | undefined;
    const activeLower = activeText.toLowerCase();
    if (activeLower === "true") isActive = true;
    else if (activeLower === "false") isActive = false;
    else if (activeText !== "") rowErrors.push("有効は true か false で指定してください");
    if (code && seen.has(code)) rowErrors.push(`分類コード「${code}」が ${seen.get(code)}行目と重複しています`);
    if (code && !seen.has(code)) seen.set(code, rowNo);

    if (rowErrors.length > 0) {
      for (const message of rowErrors) errors.push(`${rowNo}行目: ${message}`);
      continue;
    }
    rows.push({
      rowNo,
      code,
      name,
      sortOrder,
      isActive,
      memo: memoIdx === -1 ? undefined : cell(memoIdx) || null,
    });
  }
  return { rows, errors };
}

/** 分類と品目の紐づけの CSV を読む(同じ行の重複は1件にまとめる) */
export function parseAssignmentsCsv(text: string): { missing: string[] } | ParseResult<ParsedAssignmentRow> {
  const records = parseCsvRecords(text);
  const { found, missing } = headerIndexes(records[0], [...ASSIGNMENT_CSV_HEADERS]);
  if (missing.length > 0) return { missing };

  const rows: ParsedAssignmentRow[] = [];
  const errors: string[] = [];
  for (const record of records.slice(1)) {
    const cell = (idx: number) => (idx >= record.fields.length ? "" : record.fields[idx].trim());
    const rowNo = record.line;
    const categoryCode = cell(found["categoryCode"]).toUpperCase();
    const itemId = cell(found["itemId"]);
    if (!categoryCode && !itemId) continue;
    const rowErrors: string[] = [];
    if (!categoryCode) rowErrors.push("分類コードが空です");
    if (!itemId) rowErrors.push("品目コードが空です");
    if (rowErrors.length > 0) {
      for (const message of rowErrors) errors.push(`${rowNo}行目: ${message}`);
      continue;
    }
    rows.push({ rowNo, categoryCode, itemId });
  }
  return { rows, errors };
}
