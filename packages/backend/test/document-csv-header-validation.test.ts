import { describe, it, expect, beforeEach } from "vitest";
import * as schema from "../src/db/schema";
import { parseCsv } from "../src/platform/csv/csv-parser";
import { IMPORT_ENDPOINTS, postCsv, sampleCsv } from "./support/csv-import";
import { importPrerequisitesBefore, newRows, rowSnapshot, seedImportBaseline } from "./support/csv-approval-prerequisites";

/**
 * 伝票・departments・品目構成の CSV 取込で、ヘッダーの状態・伝票種別・日付の誤りは行ごとの誤りにする。
 * 1行でも誤りがあれば 400 で止め、何も書き込まない(行番号はファイル上の行。ヘッダーは1行目)。
 * 正しいサンプルが取り込めることは sampledata-import.test.ts で確かめる。
 */

const DOCUMENT_STATUSES = "DRAFT・APPROVED";
const BILLING_PAYMENT_STATUSES = "DRAFT・APPROVED・ISSUED";
const SALES_DOCUMENT_TYPES = "SALE・RETURN・DISCOUNT・CORRECTION";
const PURCHASE_DOCUMENT_TYPES = "PURCHASE・RETURN・DISCOUNT・CORRECTION";

interface Case {
  file: string;
  table: unknown;
  /** 状態の列がある時の許可値の表記 */
  statuses?: string;
  /** 伝票種別の列がある時の許可値の表記 */
  documentTypes?: string;
  /** 日付の列(列名は CSV のヘッダー名) */
  dates: string[];
}

const CASES: Case[] = [
  { file: "quotes_import_sample.csv", table: schema.quotes, statuses: DOCUMENT_STATUSES, dates: ["quoteDate", "validUntil"] },
  { file: "sales_orders_import_sample.csv", table: schema.salesOrders, statuses: DOCUMENT_STATUSES, dates: ["orderDate"] },
  { file: "sales_invoices_import_sample.csv", table: schema.salesInvoices, statuses: DOCUMENT_STATUSES, documentTypes: SALES_DOCUMENT_TYPES, dates: ["invoiceDate"] },
  { file: "billing_import_sample.csv", table: schema.billingHeaders, statuses: BILLING_PAYMENT_STATUSES, dates: ["billingDate", "periodStart", "periodEnd"] },
  { file: "purchase_orders_import_sample.csv", table: schema.orders, statuses: DOCUMENT_STATUSES, dates: ["orderDate"] },
  { file: "purchase_requisitions_import_sample.csv", table: schema.purchaseRequests, statuses: DOCUMENT_STATUSES, dates: [] },
  { file: "purchase_recognitions_import_sample.csv", table: schema.purchaseRecognitions, statuses: DOCUMENT_STATUSES, documentTypes: PURCHASE_DOCUMENT_TYPES, dates: ["recognitionDate"] },
  { file: "purchase_payments_import_sample.csv", table: schema.paymentHeaders, statuses: BILLING_PAYMENT_STATUSES, dates: ["paymentDate", "periodStart", "periodEnd"] },
];

/** 日付の列だけを持つ取込(departments・品目構成)。状態の列は見ない */
const DATE_ONLY_CASES: Case[] = [
  { file: "departments_import.csv", table: schema.departments, dates: ["validFrom", "validTo"] },
  { file: "products_bom_import_sample.csv", table: schema.itemStructures, dates: ["validFrom", "validTo"] },
];

/**
 * sampledata/ のCSVの、指定した行(1が最初のデータ行。ファイル上は2行目)の列の値を書き換えたCSV本文を作る。
 * 行の番号は、書き換えた行のファイル上の行番号(ヘッダーは1行目)と同じ。
 * データ行が1行しかないサンプルは、2行目として1行目と同じ行を足す(行番号つきの報告を確かめるため。どちらも誤りで止まる)。
 */
function editSample(file: string, edits: Array<{ dataRow: number; column: string; value: string }>): string {
  const rows = parseCsv(sampleCsv(file).replace(/^﻿/, ""));
  const header = rows[0];
  if (rows.length < 3) rows.push([...rows[1]]);
  for (const edit of edits) {
    const idx = header.indexOf(edit.column);
    if (idx < 0) throw new Error(`${file} に列 ${edit.column} がありません`);
    rows[edit.dataRow][idx] = edit.value;
  }
  return rows.map((cols) => cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n") + "\n";
}

async function importEdited(file: string, edits: Array<{ dataRow: number; column: string; value: string }>) {
  const ep = IMPORT_ENDPOINTS[file];
  return postCsv(ep.url, editSample(file, edits), !!ep.json);
}

/** 取込の前後で、表の行が増えていないことを確かめるための件数 */
async function countRows(table: unknown) {
  return (await rowSnapshot(table)).length;
}

beforeEach(async () => {
  await seedImportBaseline();
});

describe("伝票の CSV 取込: 状態・伝票種別・日付の誤りは、行番号つきで全部並べて 400 にし、何も書き込まない", () => {
  for (const c of CASES) {
    describe(c.file, () => {
      if (c.statuses) {
        it(`状態が許可されない値なら、その行の番号つきで 400(${c.statuses} のみ)`, async () => {
          await importPrerequisitesBefore(c.file);
          const before = await countRows(c.table);
          const snapshot = await rowSnapshot(c.table);

          const { status, body } = await importEdited(c.file, [
            { dataRow: 1, column: "status", value: "BOGUS" },
            { dataRow: 2, column: "status", value: "archived" },
          ]);

          expect(status).toBe(400);
          expect(body).toMatchObject({ success: false });
          const message = (body as { message: string }).message;
          expect(message).toContain(`2行目: 状態は ${c.statuses} のいずれかを指定してください`);
          expect(message).toContain(`3行目: 状態は ${c.statuses} のいずれかを指定してください`);
          expect(await countRows(c.table)).toBe(before);
          expect(newRows(snapshot, await rowSnapshot(c.table))).toHaveLength(0);
        });
      }

      if (c.documentTypes) {
        it(`伝票種別が許可されない値なら、その行の番号つきで 400(${c.documentTypes} のみ)`, async () => {
          await importPrerequisitesBefore(c.file);
          const before = await countRows(c.table);

          const { status, body } = await importEdited(c.file, [{ dataRow: 1, column: "documentType", value: "ADJUSTMENT" }]);

          expect(status).toBe(400);
          expect((body as { message: string }).message).toContain(`2行目: 伝票種別は ${c.documentTypes} のいずれかを指定してください`);
          expect(await countRows(c.table)).toBe(before);
        });
      }

      for (const column of c.dates) {
        it(`${column} が存在しない日付・解釈できない形式なら、その行の番号つきで 400 にし、何も書き込まない`, async () => {
          await importPrerequisitesBefore(c.file);
          const before = await countRows(c.table);

          const { status, body } = await importEdited(c.file, [
            { dataRow: 1, column, value: "2026-02-30" },
            { dataRow: 2, column, value: "2026年1月" },
          ]);

          expect(status).toBe(400);
          const message = (body as { message: string }).message;
          expect(message).toContain(`2行目: ${column}の日付「2026-02-30」は存在しない日付です`);
          expect(message).toContain(`3行目: ${column}の日付「2026年1月」を読み取れません`);
          expect(await countRows(c.table)).toBe(before);
        });
      }
    });
  }
});

describe("伝票の日付に ISO 8601 の日時を入れた時は、以前どおりその時刻で保存される(書き出しは日本時間の日付)", () => {
  it("見積の quoteDate に 2026-12-02T16:00:00Z を入れると 200 で、保存される時刻はその instant", async () => {
    const file = "quotes_import_sample.csv";
    await importPrerequisitesBefore(file);
    const firstId = parseCsv(sampleCsv(file).replace(/^\uFEFF/, ""))[1][0];

    const { status, body } = await importEdited(file, [{ dataRow: 1, column: "quoteDate", value: "2026-12-02T16:00:00Z" }]);

    expect(status, JSON.stringify(body)).toBe(200);
    const stored = (await rowSnapshot(schema.quotes)).find((r) => r.id === firstId);
    expect(stored?.quoteDate).toEqual(new Date("2026-12-02T16:00:00Z"));
  });
});

describe("部署・品目構成の CSV 取込: 有効期間(validFrom・validTo)の誤りは、行番号つきで 400 にし、何も書き込まない", () => {
  for (const c of DATE_ONLY_CASES) {
    it(`${c.file}: 存在しない日付・解釈できない形式なら、その行の番号つきで 400`, async () => {
      await importPrerequisitesBefore(c.file);
      const before = await countRows(c.table);

      const { status, body } = await importEdited(c.file, [
        { dataRow: 1, column: "validFrom", value: "2026-02-30" },
        { dataRow: 2, column: "validTo", value: "2026年1月" },
      ]);

      expect(status).toBe(400);
      const message = (body as { message: string }).message;
      expect(message).toContain("2行目: validFromの日付「2026-02-30」は存在しない日付です");
      expect(message).toContain("3行目: validToの日付「2026年1月」を読み取れません");
      expect(await countRows(c.table)).toBe(before);
    });
  }
});
