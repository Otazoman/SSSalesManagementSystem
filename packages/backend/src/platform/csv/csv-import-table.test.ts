import { describe, it, expect } from "vitest";
import { parseCsvImportLines, createCsvColumnFinder, readCsvCell } from "./csv-import-table";

describe("parseCsvImportLines", () => {
  it("ヘッダー行とデータ行を含む行の配列を返す", () => {
    expect(parseCsvImportLines("id,title\nQ1,見積A\nQ2,見積B")).toEqual([
      ["id", "title"],
      ["Q1", "見積A"],
      ["Q2", "見積B"],
    ]);
  });

  it("データ行が無い(ヘッダーのみ・空)時は null を返す", () => {
    expect(parseCsvImportLines("id,title")).toBeNull();
    expect(parseCsvImportLines("id,title\n")).toBeNull();
    expect(parseCsvImportLines("")).toBeNull();
  });

  it("BOM付きの CSV でも先頭の列名を正しく読める", () => {
    const lines = parseCsvImportLines("﻿id,title\nQ1,A");
    expect(lines?.[0]).toEqual(["id", "title"]);
  });
});

describe("createCsvColumnFinder", () => {
  it("列名を小文字・前後の空白を除いて比べ、列番号を返す", () => {
    const find = createCsvColumnFinder([" ID ", "Partner_Id", "title"]);
    expect(find(["id"])).toBe(0);
    expect(find(["partnerid", "partner_id"])).toBe(1);
    expect(find(["TITLE"])).toBe(2);
  });

  it("候補のどれにも一致しない列は -1 を返す", () => {
    const find = createCsvColumnFinder(["id"]);
    expect(find(["memo", "memo_text"])).toBe(-1);
  });

  it("候補が複数ある時は、最初に見つかった列を返す(どちらかの名前があればよい)", () => {
    const find = createCsvColumnFinder(["partner_id", "partnerid"]);
    expect(find(["partnerid", "partner_id"])).toBe(0);
  });
});

describe("readCsvCell", () => {
  it("値を前後の空白を除いて返す", () => {
    expect(readCsvCell(["  A001 ", "x"], 0)).toBe("A001");
  });

  it("空欄(空白だけを含む)の時は null を返す", () => {
    expect(readCsvCell(["", "   "], 0)).toBeNull();
    expect(readCsvCell(["", "   "], 1)).toBeNull();
  });

  it("列番号が -1 の時(列が無い)は null を返す", () => {
    expect(readCsvCell(["A"], -1)).toBeNull();
  });

  it("行の列数より後ろの列は null を返す(行が短い CSV でも落ちない)", () => {
    expect(readCsvCell(["A"], 3)).toBeNull();
  });
});
