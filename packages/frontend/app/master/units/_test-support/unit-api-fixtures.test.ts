import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { unitListResponseSchema, unitRecordSchema, registerUnitResponseSchema } from "shared/master/units";
import { unitRecordFixture, unitListFixture, registerUnitFixture } from "./unit-api-fixtures";

// 単位マスタのフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("単位マスタの API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("unitRecordFixture は unitRecordSchema に合う", () => {
    expect(v.safeParse(unitRecordSchema, unitRecordFixture({ code: "PCS", name: "個", status: "active" })).success).toBe(true);
  });

  it("unitListFixture は unitListResponseSchema に合う(0件・複数件)", () => {
    expect(v.safeParse(unitListResponseSchema, unitListFixture([])).success).toBe(true);
    const list = unitListFixture([
      { code: "PCS", name: "個", status: "active" },
      { code: "TMP", name: "仮登録単位", status: "temporary" },
    ]);
    expect(v.safeParse(unitListResponseSchema, list).success).toBe(true);
  });

  it("registerUnitFixture は registerUnitResponseSchema に合う", () => {
    expect(v.safeParse(registerUnitResponseSchema, registerUnitFixture()).success).toBe(true);
  });

  it("監査列が無い古い形は、定義に合わないと判定される(フィクスチャの検査が働くことの確認)", () => {
    expect(v.safeParse(unitRecordSchema, { code: "PCS", name: "個", status: "active" }).success).toBe(false);
  });
});
