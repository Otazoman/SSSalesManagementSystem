import { describe, it, expect } from "vitest";
import { DOCUMENT_TYPES } from "./document-types";

describe("DOCUMENT_TYPES", () => {
  it("23 種類あり、キーと接頭辞が重複しない", () => {
    expect(DOCUMENT_TYPES).toHaveLength(23);
    expect(new Set(DOCUMENT_TYPES.map((d) => d.key)).size).toBe(DOCUMENT_TYPES.length);
    expect(new Set(DOCUMENT_TYPES.map((d) => d.defaultPrefix)).size).toBe(DOCUMENT_TYPES.length);
  });

  it("画面で設定しない種類は4つだけ(単体支払・返金・一時保管・倉庫間移動)", () => {
    const notConfigurable = DOCUMENT_TYPES.filter((d) => !d.configurableOnScreen).map((d) => d.key);
    expect(notConfigurable).toEqual(["cash_disbursement", "refund", "temporary_holding", "stock_transfer"]);
    expect(DOCUMENT_TYPES.filter((d) => d.configurableOnScreen)).toHaveLength(19);
  });
});
