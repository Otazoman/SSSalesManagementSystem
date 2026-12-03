import * as v from "valibot";
import {
  registerLocationResponseSchema,
  locationListResponseSchema,
  locationRecordSchema,
  type LocationRecord,
} from "shared/master/locations";

// ロケーションマスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/locations.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const AUDIT = {
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

type LocationFields = Pick<LocationRecord, "id" | "warehouseId" | "name" | "status"> & Partial<LocationRecord>;

/** GET /api/locations の1件分(監査列つき)。locationRecordSchema に合わなければ例外 */
export function locationRecordFixture(fields: LocationFields): LocationRecord {
  const record: LocationRecord = { memo: null, ...AUDIT, ...fields };
  v.parse(locationRecordSchema, record);
  return record;
}

/** GET /api/locations(page/limit 未指定)の応答(配列)。locationListResponseSchema に合わなければ例外 */
export function locationListFixture(items: LocationFields[]): LocationRecord[] {
  const body = items.map((item) => locationRecordFixture(item));
  v.parse(locationListResponseSchema, body);
  return body;
}

/** POST /api/locations/register の応答。registerLocationResponseSchema に合わなければ例外 */
export function registerLocationFixture(status: string = "active") {
  const body = { success: true, message: "ロケーションを登録しました", status };
  v.parse(registerLocationResponseSchema, body);
  return body;
}
