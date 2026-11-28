import { describe, it, expect } from "vitest";
import * as v from "valibot";
import {
  roundQuantity,
  sumQuantities,
  hasValidQuantityDecimals,
  quantityDecimals,
  parseCsvQuantity,
  assertCsvQuantityColumn,
  QUANTITY_DECIMALS_MESSAGE,
} from "./quantity";
import { BadRequestError } from "../http/http-error";

// TSK-015: 数量の小数の誤差を丸める共通の関数
describe("roundQuantity", () => {
  it("浮動小数の誤差を小数3桁に丸める", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(roundQuantity(0.1 + 0.2)).toBe(0.3);
    expect(roundQuantity(0.3 - 0.1 - 0.2)).toBe(0);
    expect(roundQuantity(1.1 * 3)).toBe(3.3);
  });

  it("小数4桁目で丸める(0.5 は 0 から遠い方へ)", () => {
    expect(roundQuantity(1.2344)).toBe(1.234);
    expect(roundQuantity(1.2346)).toBe(1.235);
    expect(roundQuantity(-1.2346)).toBe(-1.235);
  });

  it("-0 は 0、数値でないもの・null は 0、文字列は数値にする", () => {
    expect(Object.is(roundQuantity(-0.0001), 0)).toBe(true);
    expect(roundQuantity(null)).toBe(0);
    expect(roundQuantity(undefined)).toBe(0);
    expect(roundQuantity("abc")).toBe(0);
    expect(roundQuantity("2.5")).toBe(2.5);
  });
});

describe("sumQuantities", () => {
  it("合計を小数3桁に丸める(null・文字列も扱う)", () => {
    expect(sumQuantities([0.1, 0.2])).toBe(0.3);
    expect(sumQuantities([0.1, null, "0.2", undefined])).toBe(0.3);
    expect(sumQuantities([])).toBe(0);
  });
});

describe("hasValidQuantityDecimals", () => {
  it("小数3桁までは true、4桁以上・数値でないものは false", () => {
    expect(hasValidQuantityDecimals(1)).toBe(true);
    expect(hasValidQuantityDecimals(0.001)).toBe(true);
    expect(hasValidQuantityDecimals(1.234)).toBe(true);
    expect(hasValidQuantityDecimals(-2.5)).toBe(true);
    expect(hasValidQuantityDecimals(0.1 + 0.2)).toBe(true);
    expect(hasValidQuantityDecimals(1.2345)).toBe(false);
    expect(hasValidQuantityDecimals(0.0001)).toBe(false);
    expect(hasValidQuantityDecimals(Number.NaN)).toBe(false);
  });
});

describe("quantityDecimals(valibot)", () => {
  const schema = v.pipe(v.number(), quantityDecimals());

  it("小数3桁までは通し、4桁以上は共通の文言で止める", () => {
    expect(v.safeParse(schema, 1.234).success).toBe(true);
    const result = v.safeParse(schema, 1.2345);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.issues[0].message).toBe(QUANTITY_DECIMALS_MESSAGE);
  });
});

describe("parseCsvQuantity", () => {
  it("空なら既定の値、小数3桁までならその数", () => {
    expect(parseCsvQuantity(null, 1)).toBe(1);
    expect(parseCsvQuantity("", 1)).toBe(1);
    expect(parseCsvQuantity("2.125", 1)).toBe(2.125);
  });

  it("小数4桁以上は 400(BadRequestError)", () => {
    expect(() => parseCsvQuantity("1.2345", 1)).toThrow(BadRequestError);
    expect(() => parseCsvQuantity("1.2345", 1)).toThrow(`${QUANTITY_DECIMALS_MESSAGE}(1.2345)`);
  });

  it("数値でない値は今までどおり Number() の結果を返す", () => {
    expect(parseCsvQuantity("abc", 1)).toBeNaN();
  });
});

describe("assertCsvQuantityColumn", () => {
  const rows = [["id", "qty"], ["A", "1.5"], ["B", ""], ["C", "abc"], ["D", "1.2345"]];

  it("小数4桁以上の行があれば、行番号付きで 400", () => {
    expect(() => assertCsvQuantityColumn(rows, 1)).toThrow(`5行目: ${QUANTITY_DECIMALS_MESSAGE}(1.2345)`);
  });

  it("小数3桁まで・空・数値でない値は通す。列が無い(-1)時は確かめない", () => {
    expect(() => assertCsvQuantityColumn(rows.slice(0, 4), 1)).not.toThrow();
    expect(() => assertCsvQuantityColumn(rows, -1)).not.toThrow();
  });
});
