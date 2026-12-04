import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { salesOrderRecordSchema } from "shared/sales/orders";
import { salesOrderRecordFixture } from "./order-api-fixtures";

// 受注のフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("受注の API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("salesOrderRecordFixture は salesOrderRecordSchema に合う", () => {
    expect(v.safeParse(salesOrderRecordSchema, salesOrderRecordFixture({ id: "SO-1", status: "APPROVED" })).success).toBe(true);
  });

  it("監査列が無い古い形は、定義に合わないと判定される", () => {
    const rest: Record<string, unknown> = { ...salesOrderRecordFixture({ id: "SO-1" }) };
    delete rest.createdBy;
    expect(v.safeParse(salesOrderRecordSchema, rest).success).toBe(false);
  });
});
