import { describe, it, expect } from "vitest";
import * as v from "valibot";
import {
  departmentListResponseSchema,
  departmentMutationResponseSchema,
  departmentRecordSchema,
} from "shared/master/departments";
import {
  departmentRecordFixture,
  departmentListFixture,
  departmentMutationFixture,
} from "./department-api-fixtures";

// 部署マスタのフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("部署マスタの API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("departmentRecordFixture は departmentRecordSchema に合う(親つきも)", () => {
    expect(v.safeParse(departmentRecordSchema, departmentRecordFixture({ id: "0001", name: "本社", surrogateId: "s1" })).success).toBe(true);
    expect(
      v.safeParse(
        departmentRecordSchema,
        departmentRecordFixture({ id: "0002", name: "開発部", surrogateId: "s2", parentDepartmentId: "0001", parentDepartmentSurrogateId: "s1" }),
      ).success,
    ).toBe(true);
  });

  it("departmentListFixture は departmentListResponseSchema に合う(0件・複数件)", () => {
    expect(v.safeParse(departmentListResponseSchema, departmentListFixture([])).success).toBe(true);
    const list = departmentListFixture([
      { id: "0001", name: "本社", surrogateId: "s1" },
      { id: "0002", name: "開発部", surrogateId: "s2", validTo: "2020-12-31T00:00:00.000Z" },
    ]);
    expect(v.safeParse(departmentListResponseSchema, list).success).toBe(true);
  });

  it("departmentMutationFixture は departmentMutationResponseSchema に合う", () => {
    expect(v.safeParse(departmentMutationResponseSchema, departmentMutationFixture("部署マスタを追加しました")).success).toBe(true);
  });

  it("監査列や surrogateId が無い古い形は、定義に合わないと判定される", () => {
    expect(v.safeParse(departmentRecordSchema, { id: "0001", name: "本社", parentDepartmentId: null, memo: null, validFrom: "2020-01-01T00:00:00.000Z", validTo: null }).success).toBe(false);
  });
});
