import { describe, it, expect } from "vitest";
import { assertCsvRowLimit, listCsvTooManyRowsMessage, LIST_CSV_FETCH_LIMIT, LIST_CSV_MAX_ROWS } from "./csv-writer";
import { BadRequestError } from "../http/http-error";

// PERF-14: 一覧 CSV の行数上限の helper
describe("LIST_CSV_MAX_ROWS / LIST_CSV_FETCH_LIMIT", () => {
  it("上限は 10,000 行、取得の LIMIT は上限+1", () => {
    expect(LIST_CSV_MAX_ROWS).toBe(10000);
    expect(LIST_CSV_FETCH_LIMIT).toBe(10001);
  });
});

describe("assertCsvRowLimit", () => {
  it("上限ちょうどの行は、そのまま返す", () => {
    const rows = Array.from({ length: LIST_CSV_MAX_ROWS }, (_, i) => i);
    expect(assertCsvRowLimit(rows)).toBe(rows);
  });

  it("上限を 1 行超えると BadRequestError(400)を投げる", () => {
    const rows = Array.from({ length: LIST_CSV_MAX_ROWS + 1 }, (_, i) => i);
    expect(() => assertCsvRowLimit(rows)).toThrow(BadRequestError);
    expect(() => assertCsvRowLimit(rows)).toThrow(listCsvTooManyRowsMessage());
  });

  it("上限は引数で変えられる", () => {
    expect(() => assertCsvRowLimit([1, 2, 3], 2)).toThrow(listCsvTooManyRowsMessage(2));
    expect(assertCsvRowLimit([1, 2], 2)).toEqual([1, 2]);
  });
});

describe("listCsvTooManyRowsMessage", () => {
  it("伝票の抽出と同じ文言(上限は桁区切り)", () => {
    expect(listCsvTooManyRowsMessage()).toBe("件数が多すぎます。条件を絞ってください(上限 10,000 行)");
  });
});
