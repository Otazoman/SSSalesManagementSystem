import { describe, it, expect } from "vitest";
import { buildPdfLineItem } from "./build-pdf-line-item";
import { DEFAULT_ITEM_NAME } from "../documents/document-defaults";

describe("buildPdfLineItem", () => {
  it("品目名・数量・単価をそのまま印字用の形にする", () => {
    expect(buildPdfLineItem({ itemName: "ボルト", quantity: 3, unitPrice: 120 })).toEqual({
      itemName: "ボルト",
      quantity: 3,
      unitPrice: 120,
    });
  });

  it("品目名が空(null・空文字)の時はマスタ品目の既定値にする", () => {
    expect(buildPdfLineItem({ itemName: null, quantity: 1, unitPrice: 1 }).itemName).toBe(DEFAULT_ITEM_NAME);
    expect(buildPdfLineItem({ itemName: "", quantity: 1, unitPrice: 1 }).itemName).toBe(DEFAULT_ITEM_NAME);
  });

  it("元の行の他の項目は含めない(帳票ごとの項目は呼び出し側で足す)", () => {
    const row = { itemName: "A", quantity: 1, unitPrice: 2, deliveryDate: "2026-01-01" };
    expect(Object.keys(buildPdfLineItem(row))).toEqual(["itemName", "quantity", "unitPrice"]);
  });
});
