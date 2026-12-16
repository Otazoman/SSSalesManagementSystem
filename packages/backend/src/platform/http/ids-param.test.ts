import { describe, it, expect } from "vitest";
import { parseIdsParam, BY_IDS_MAX_COUNT } from "./ids-param";

describe("parseIdsParam", () => {
  it("カンマで分け、空白と空要素と重複を除く", () => {
    expect(parseIdsParam(" A ,B,,A, C ")).toEqual(["A", "B", "C"]);
  });

  it("未指定・空は空配列", () => {
    expect(parseIdsParam(undefined)).toEqual([]);
    expect(parseIdsParam("")).toEqual([]);
    expect(parseIdsParam(" , ")).toEqual([]);
  });

  it("上限ちょうどは通り、超えると 400 の業務エラー", () => {
    const max = Array.from({ length: BY_IDS_MAX_COUNT }, (_, i) => `ID-${i}`).join(",");
    expect(parseIdsParam(max)).toHaveLength(BY_IDS_MAX_COUNT);
    const over = `${max},ID-EXTRA`;
    expect(() => parseIdsParam(over)).toThrow(/200件まで/);
  });
});
