import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { locationListResponseSchema, locationRecordSchema, registerLocationResponseSchema } from "shared/master/locations";
import { locationRecordFixture, locationListFixture, registerLocationFixture } from "./location-api-fixtures";

// ロケーションマスタのフロントのテストが使う API 応答のフィクスチャが、shared の応答の定義(backend と同じ)に合うことを確かめる
describe("ロケーションマスタの API 応答のフィクスチャ(shared の定義と一致)", () => {
  it("locationRecordFixture は locationRecordSchema に合う", () => {
    expect(v.safeParse(locationRecordSchema, locationRecordFixture({ id: "LOC-A-01", warehouseId: "WH-1", name: "A棚1段目", status: "active" })).success).toBe(true);
  });

  it("locationListFixture は locationListResponseSchema に合う(0件・複数件)", () => {
    expect(v.safeParse(locationListResponseSchema, locationListFixture([])).success).toBe(true);
    const list = locationListFixture([
      { id: "LOC-A-01", warehouseId: "WH-1", name: "A棚1段目", status: "active", memo: "メモ" },
      { id: "LOC-B-01", warehouseId: "WH-1", name: "仮登録棚", status: "temporary" },
    ]);
    expect(v.safeParse(locationListResponseSchema, list).success).toBe(true);
  });

  it("registerLocationFixture は registerLocationResponseSchema に合う", () => {
    expect(v.safeParse(registerLocationResponseSchema, registerLocationFixture()).success).toBe(true);
  });

  it("監査列が無い古い形は、定義に合わないと判定される(フィクスチャの検査が働くことの確認)", () => {
    expect(v.safeParse(locationRecordSchema, { id: "LOC-A-01", warehouseId: "WH-1", name: "A棚1段目", memo: null, status: "active" }).success).toBe(false);
  });
});
