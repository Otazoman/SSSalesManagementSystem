import * as v from "valibot";
import { partnerListResponseSchema, partnerRecordSchema, type PartnerRecord as PartnerRecordJson } from "shared/master/partners";
import type { PartnerRecord } from "../_types";

// 取引先マスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/partners.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する)。

const AUDIT = {
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** GET /api/partners の1件分(添付・口座・監査列つき)。省略した項目は応答と同じ既定値(空)にする。定義に合わなければ例外 */
export function partnerFixture(
  fields: Pick<PartnerRecord, "id" | "name" | "type" | "status"> & Partial<PartnerRecord>,
): PartnerRecord {
  const record: PartnerRecord = {
    postalCode: null,
    address: null,
    phone: null,
    fax: null,
    creditLimit: 0,
    closingDay: null,
    paymentMonthOffset: null,
    paymentDay: null,
    paymentMethod: null,
    qualifiedInvoiceNumber: null,
    corporateNumber: null,
    antiSocialCheckStatus: "UNCHECKED",
    antiSocialCheckMemo: null,
    contractDate: null,
    contractValidTo: null,
    memo: null,
    attachments: [],
    bankAccounts: [],
    ...AUDIT,
    ...fields,
  };
  v.parse(partnerRecordSchema, record);
  return record;
}

/** GET /api/partners(page/limit 未指定)の応答(配列)。定義に合わなければ例外 */
export function partnerListFixture(items: PartnerRecordJson[] | PartnerRecord[]): PartnerRecord[] {
  v.parse(partnerListResponseSchema, items);
  return items as PartnerRecord[];
}
