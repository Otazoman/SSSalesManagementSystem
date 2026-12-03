import * as v from "valibot";
import {
  registerUnitResponseSchema,
  unitListResponseSchema,
  unitRecordSchema,
  type UnitRecord,
} from "shared/master/units";

// 単位マスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/units.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const AUDIT = {
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** GET /api/units の1件分(監査列つき)。unitRecordSchema に合わなければ例外 */
export function unitRecordFixture(fields: Pick<UnitRecord, "code" | "name" | "status"> & Partial<UnitRecord>): UnitRecord {
  const record: UnitRecord = { ...AUDIT, ...fields };
  v.parse(unitRecordSchema, record);
  return record;
}

/** GET /api/units(page/limit 未指定)の応答(配列)。unitListResponseSchema に合わなければ例外 */
export function unitListFixture(items: Array<Pick<UnitRecord, "code" | "name" | "status">>): UnitRecord[] {
  const body = items.map((item) => unitRecordFixture(item));
  v.parse(unitListResponseSchema, body);
  return body;
}

/** POST /api/units/register の応答。registerUnitResponseSchema に合わなければ例外 */
export function registerUnitFixture(status: string = "active") {
  const body = { success: true, message: "単位を登録しました", status };
  v.parse(registerUnitResponseSchema, body);
  return body;
}
