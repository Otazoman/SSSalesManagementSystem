import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { accountListResponseSchema, accountRecordSchema, registerAccountResponseSchema } from "shared/master/accounts";
import { accountRecordFixture, accountListFixture, registerAccountFixture } from "./account-api-fixtures";

// 勘定科目マスタのフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("勘定科目マスタの API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("accountRecordFixture は accountRecordSchema に合う", () => {
    expect(v.safeParse(accountRecordSchema, accountRecordFixture({ code: "1000", name: "現金", status: "active" })).success).toBe(true);
  });

  it("accountListFixture は accountListResponseSchema に合う(0件・複数件)", () => {
    expect(v.safeParse(accountListResponseSchema, accountListFixture([])).success).toBe(true);
    const list = accountListFixture([
      { code: "1000", name: "現金", status: "active" },
      { code: "1001", name: "仮科目", status: "temporary" },
    ]);
    expect(v.safeParse(accountListResponseSchema, list).success).toBe(true);
  });

  it("registerAccountFixture は registerAccountResponseSchema に合う", () => {
    expect(v.safeParse(registerAccountResponseSchema, registerAccountFixture()).success).toBe(true);
  });

  it("監査列が無い古い形は、定義に合わないと判定される(フィクスチャの検査が働くことの確認)", () => {
    expect(v.safeParse(accountRecordSchema, { code: "1000", name: "現金", externalMappingCode: null, status: "active", memo: null }).success).toBe(false);
  });
});
