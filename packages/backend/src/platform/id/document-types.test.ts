import { describe, it, expect } from "vitest";
import { DOCUMENT_TYPES } from "./document-types";

describe("DOCUMENT_TYPES(backend の伝票番号の対象一覧)", () => {
  it("shared の一覧と同じ23種類を返す", () => {
    expect(DOCUMENT_TYPES).toHaveLength(23);
    expect(DOCUMENT_TYPES.find((d) => d.key === "cash_disbursement")).toMatchObject({ label: "支払(単体支払)", defaultPrefix: "PV" });
    expect(DOCUMENT_TYPES.find((d) => d.key === "stock_transfer")).toMatchObject({ defaultPrefix: "TF" });
  });
});
