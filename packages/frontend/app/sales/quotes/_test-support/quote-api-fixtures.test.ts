import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { quoteRecordSchema } from "shared/sales/quotes";
import { quoteRecordFixture } from "./quote-api-fixtures";

// 見積のフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("見積の API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("quoteRecordFixture は quoteRecordSchema に合う", () => {
    expect(v.safeParse(quoteRecordSchema, quoteRecordFixture({ id: "Q-1", status: "APPROVED" })).success).toBe(true);
  });

  it("監査列が無い古い形は、定義に合わないと判定される", () => {
    const rest: Record<string, unknown> = { ...quoteRecordFixture({ id: "Q-1" }) };
    delete rest.createdBy;
    expect(v.safeParse(quoteRecordSchema, rest).success).toBe(false);
  });
});
