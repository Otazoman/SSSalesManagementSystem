import * as v from "valibot";
import { partnerContactListResponseSchema, partnerContactRecordSchema, type PartnerContactRecord } from "shared/master/partner-contacts";

// 取引先担当者マスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/partner-contacts.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する)。

const AUDIT = {
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** GET /api/partner-contacts の1件分。省略した項目は応答と同じ既定値(空・帳票なし・監査列つき)にする */
export function partnerContactFixture(
  fields: Pick<PartnerContactRecord, "id" | "partnerId" | "contactType" | "status"> & Partial<PartnerContactRecord>,
): PartnerContactRecord {
  const record: PartnerContactRecord = {
    internalUserId: null,
    name: null,
    email: null,
    phone: null,
    fax: null,
    departmentName: null,
    isEmailTarget: false,
    memo: null,
    documentTypes: [],
    ...AUDIT,
    ...fields,
  };
  v.parse(partnerContactRecordSchema, record);
  return record;
}

/** GET /api/partner-contacts(page/limit 未指定)の応答(配列)。定義に合わなければ例外 */
export function partnerContactListFixture(items: PartnerContactRecord[]): PartnerContactRecord[] {
  v.parse(partnerContactListResponseSchema, items);
  return items;
}
