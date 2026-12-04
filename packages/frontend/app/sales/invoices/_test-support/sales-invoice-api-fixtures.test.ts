import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { salesInvoiceRecordSchema } from "shared/sales/invoices";
import { salesInvoiceRecordFixture } from "./sales-invoice-api-fixtures";

// 売上のフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("売上の API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("salesInvoiceRecordFixture は salesInvoiceRecordSchema に合う", () => {
    expect(v.safeParse(salesInvoiceRecordSchema, salesInvoiceRecordFixture({ id: "UR-1", documentType: "RETURN" })).success).toBe(true);
  });

  it("監査列が無い古い形は、定義に合わないと判定される", () => {
    const rest: Record<string, unknown> = { ...salesInvoiceRecordFixture({ id: "UR-1" }) };
    delete rest.createdBy;
    expect(v.safeParse(salesInvoiceRecordSchema, rest).success).toBe(false);
  });
});
