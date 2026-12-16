import { describe, it, expect } from "vitest";
import { byIdsBody, byScanCodeBody } from "./master-lookup-fixtures";

const rows = [
  { id: "ITEM-1", status: "active", productBarcode: "4900000000001" },
  { id: "ITEM-2", status: "active", productBarcode: null },
  { id: "ITEM-3", status: "suspended", productBarcode: null },
];

describe("master-lookup-fixtures", () => {
  it("by-ids は指定した id の行だけを返す", () => {
    expect(byIdsBody(rows, "/api/products/by-ids?ids=ITEM-2,ITEM-3").map((r) => r.id)).toEqual(["ITEM-2", "ITEM-3"]);
  });

  it("by-scan-code は商品バーコードを優先し、有効な品目だけで照合する", () => {
    expect(byScanCodeBody(rows, "/api/products/by-scan-code?code=4900000000001").product?.id).toBe("ITEM-1");
    expect(byScanCodeBody(rows, "/api/products/by-scan-code?code=ITEM-2").product?.id).toBe("ITEM-2");
    expect(byScanCodeBody(rows, "/api/products/by-scan-code?code=ITEM-3").product).toBeNull();
    expect(byScanCodeBody(rows, "/api/products/by-scan-code?code=NONE").product).toBeNull();
  });
});
