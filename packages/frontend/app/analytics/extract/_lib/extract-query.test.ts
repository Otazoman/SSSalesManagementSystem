import { describe, it, expect } from "vitest";
import { buildExtractQuery, changeExtractType, INITIAL_EXTRACT_FORM, statusOptionsOf } from "./extract-query";

describe("buildExtractQuery", () => {
  it("種類だけなら種類だけを送る(空の項目は省く)", () => {
    expect(buildExtractQuery(INITIAL_EXTRACT_FORM)).toBe("type=sales_invoices");
  });

  it("入力した項目を、クエリに入れる", () => {
    const query = buildExtractQuery({
      type: "purchase_orders",
      from: "2026-11-01",
      to: "2026-11-30",
      partnerId: "P-3",
      itemId: "ITEM-1",
      status: "APPROVED",
    });
    const params = new URLSearchParams(query);
    expect(params.get("type")).toBe("purchase_orders");
    expect(params.get("from")).toBe("2026-11-01");
    expect(params.get("to")).toBe("2026-11-30");
    expect(params.get("partnerId")).toBe("P-3");
    expect(params.get("itemId")).toBe("ITEM-1");
    expect(params.get("status")).toBe("APPROVED");
  });
});

describe("changeExtractType", () => {
  it("種類を変えても、その種類にある状態は残す", () => {
    const next = changeExtractType({ ...INITIAL_EXTRACT_FORM, status: "APPROVED" }, "billing");
    expect(next).toMatchObject({ type: "billing", status: "APPROVED" });
  });

  it("その種類に無い状態は外す(見積の失注は請求に無い)", () => {
    const next = changeExtractType({ ...INITIAL_EXTRACT_FORM, type: "quotes", status: "LOST" }, "billing");
    expect(next).toMatchObject({ type: "billing", status: "" });
  });
});

describe("statusOptionsOf", () => {
  it("見積には失注があり、請求には発行済みがある", () => {
    expect(statusOptionsOf("quotes").map((o) => o.value)).toContain("LOST");
    expect(statusOptionsOf("billing").map((o) => o.label)).toContain("🔵 発行済み");
    expect(statusOptionsOf("billing").map((o) => o.value)).not.toContain("PENDING_DELETION");
  });
});
