import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { refundRecordSchema } from "shared/sales/refunds";
import { purchaseRefundRecordSchema } from "shared/purchase/refunds";
import { refundFixture } from "./refund-api-fixtures";

// 返金のフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義に合うことを確かめる
describe("返金の API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("得意先への返金は売上側の定義に合う", () => {
    expect(v.safeParse(refundRecordSchema, refundFixture({ id: "RF-1", direction: "TO_CUSTOMER" })).success).toBe(true);
  });

  it("仕入先からの返金は仕入側の定義に合う", () => {
    expect(v.safeParse(purchaseRefundRecordSchema, refundFixture({ id: "RF-2", direction: "FROM_SUPPLIER", sourceType: "PAYMENT" })).success).toBe(true);
  });
});
