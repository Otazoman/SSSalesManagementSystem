import { describe, it, expect } from "vitest";
import { buildDocumentPickerUrl } from "./use-document-picker";

// BUG-165: 一覧の URL に状態(status)を付ける。status を渡さない時は従来と同じ URL になること

describe("buildDocumentPickerUrl(status)", () => {
  it("status を渡さない時は従来どおりの URL になる", () => {
    expect(buildDocumentPickerUrl("/api/shipment-instructions", { page: 1, keyword: "", sortBy: "instructedShipDate" })).toBe(
      "/api/shipment-instructions?page=1&limit=20&sortBy=instructedShipDate%2Cid&sortOrder=desc%2Cdesc",
    );
  });

  it("keyword がある時も、status を渡さなければ従来どおり", () => {
    expect(buildDocumentPickerUrl("/api/receipt-instructions?x=1", { page: 2, keyword: "RI", sortBy: "instructedReceiveDate" })).toBe(
      "/api/receipt-instructions?x=1&page=2&limit=20&sortBy=instructedReceiveDate%2Cid&sortOrder=desc%2Cdesc&keyword=RI",
    );
  });

  it("status を渡すと status=... が付く(カンマは %2C に符号化される)", () => {
    const url = buildDocumentPickerUrl("/api/shipment-instructions", {
      page: 1,
      keyword: "",
      sortBy: "instructedShipDate",
      status: "APPROVED,PARTIALLY_FULFILLED",
    });
    expect(url).toBe(
      "/api/shipment-instructions?page=1&limit=20&sortBy=instructedShipDate%2Cid&sortOrder=desc%2Cdesc&status=APPROVED%2CPARTIALLY_FULFILLED",
    );
    expect(new URL(url, "http://localhost").searchParams.get("status")).toBe("APPROVED,PARTIALLY_FULFILLED");
  });

  it("空文字の status は付けない", () => {
    expect(buildDocumentPickerUrl("/api/shipment-instructions", { page: 1, keyword: "", sortBy: "instructedShipDate", status: "" })).toBe(
      "/api/shipment-instructions?page=1&limit=20&sortBy=instructedShipDate%2Cid&sortOrder=desc%2Cdesc",
    );
  });
});
