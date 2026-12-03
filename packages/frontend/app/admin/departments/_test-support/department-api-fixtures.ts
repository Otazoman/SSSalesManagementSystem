import * as v from "valibot";
import {
  departmentListResponseSchema,
  departmentMutationResponseSchema,
  departmentRecordSchema,
  type DepartmentRecord,
} from "shared/master/departments";

// 部署マスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/departments.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const AUDIT = {
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** GET /api/departments の1件分(親の列・監査列つき)。departmentRecordSchema に合わなければ例外 */
export function departmentRecordFixture(
  fields: Pick<DepartmentRecord, "id" | "name" | "surrogateId"> & Partial<DepartmentRecord>,
): DepartmentRecord {
  const record: DepartmentRecord = {
    parentDepartmentId: null,
    parentDepartmentSurrogateId: null,
    memo: null,
    validFrom: "2020-01-01T00:00:00.000Z",
    validTo: null,
    ...AUDIT,
    ...fields,
  };
  v.parse(departmentRecordSchema, record);
  return record;
}

/** GET /api/departments(page/limit 未指定)の応答(配列)。departmentListResponseSchema に合わなければ例外 */
export function departmentListFixture(
  items: Array<Pick<DepartmentRecord, "id" | "name" | "surrogateId"> & Partial<DepartmentRecord>>,
): DepartmentRecord[] {
  const body = items.map((item) => departmentRecordFixture(item));
  v.parse(departmentListResponseSchema, body);
  return body;
}

/** 登録・変更・無効化・復元の成功応答。departmentMutationResponseSchema に合わなければ例外 */
export function departmentMutationFixture(message: string) {
  const body = { success: true, message };
  v.parse(departmentMutationResponseSchema, body);
  return body;
}
