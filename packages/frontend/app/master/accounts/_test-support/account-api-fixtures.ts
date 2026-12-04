import * as v from "valibot";
import {
  accountListResponseSchema,
  accountRecordSchema,
  registerAccountResponseSchema,
  type AccountRecord,
} from "shared/master/accounts";

// 勘定科目マスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/accounts.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const AUDIT = {
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** GET /api/accounts の1件分(監査列つき)。accountRecordSchema に合わなければ例外 */
export function accountRecordFixture(
  fields: Pick<AccountRecord, "code" | "name" | "status"> & Partial<AccountRecord>,
): AccountRecord {
  const record: AccountRecord = { externalMappingCode: null, memo: null, ...AUDIT, ...fields };
  v.parse(accountRecordSchema, record);
  return record;
}

/** GET /api/accounts(page/limit 未指定)の応答(配列)。accountListResponseSchema に合わなければ例外 */
export function accountListFixture(
  items: Array<Pick<AccountRecord, "code" | "name" | "status">>,
): AccountRecord[] {
  const body = items.map((item) => accountRecordFixture(item));
  v.parse(accountListResponseSchema, body);
  return body;
}

/** POST /api/accounts/register の応答。registerAccountResponseSchema に合わなければ例外 */
export function registerAccountFixture(status: string = "active") {
  const body = { success: true, message: "科目を登録しました", status };
  v.parse(registerAccountResponseSchema, body);
  return body;
}
