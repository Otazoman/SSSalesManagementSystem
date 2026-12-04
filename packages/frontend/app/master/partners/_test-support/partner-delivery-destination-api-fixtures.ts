import * as v from "valibot";
import {
  partnerDeliveryDestinationListResponseSchema,
  partnerDeliveryDestinationRecordSchema,
  registerPartnerDeliveryDestinationResponseSchema,
  type PartnerDeliveryDestinationRecord,
} from "shared/master/partner-delivery-destinations";

// 納品先マスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/partner-delivery-destinations.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する)。

const AUDIT = {
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** GET /api/partner-delivery-destinations の1件分(監査列つき)。定義に合わなければ例外 */
export function partnerDeliveryDestinationFixture(
  fields: Pick<PartnerDeliveryDestinationRecord, "id" | "partnerId" | "name" | "status"> &
    Partial<PartnerDeliveryDestinationRecord>,
): PartnerDeliveryDestinationRecord {
  const record: PartnerDeliveryDestinationRecord = {
    postalCode: null,
    address: null,
    phone: null,
    memo: null,
    ...AUDIT,
    ...fields,
  };
  v.parse(partnerDeliveryDestinationRecordSchema, record);
  return record;
}

/** GET /api/partner-delivery-destinations の応答(配列)。定義に合わなければ例外 */
export function partnerDeliveryDestinationListFixture(
  items: Array<PartnerDeliveryDestinationRecord>,
): PartnerDeliveryDestinationRecord[] {
  v.parse(partnerDeliveryDestinationListResponseSchema, items);
  return items;
}

/** POST /api/partner-delivery-destinations/register の応答。定義に合わなければ例外 */
export function registerPartnerDeliveryDestinationFixture(id: string, status: string = "active") {
  const body = {
    success: true,
    id,
    status,
    message: status === "temporary" ? "納品先を仮登録し、承認を申請しました(承認待ち)" : "納品先を登録しました",
  };
  v.parse(registerPartnerDeliveryDestinationResponseSchema, body);
  return body;
}
