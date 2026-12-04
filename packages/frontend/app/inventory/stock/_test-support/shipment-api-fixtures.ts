import * as v from "valibot";
import { shipmentHeaderRecordSchema, type ShipmentHeaderRecord } from "shared/inventory/shipments";

// 出庫のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/inventory/shipments.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const HEADER_DEFAULTS = {
  partnerId: null,
  shipmentInstructionId: null,
  salesOrderId: null,
  destinationWarehouseId: null,
  currentApprovalLayer: 1,
  approvalFlowId: null,
  memo: null,
  deliveryNoteR2Path: null,
  directReceiptHeaderId: null,
};

/** GET /api/stock-shipments の1件(ヘッダー)。shipmentHeaderRecordSchema に合わなければ例外 */
export function shipmentHeaderFixture(
  fields: Pick<ShipmentHeaderRecord, "id" | "status"> & Partial<ShipmentHeaderRecord>,
): ShipmentHeaderRecord {
  const record: ShipmentHeaderRecord = {
    ...HEADER_DEFAULTS,
    shippedDate: "2026-11-20T00:00:00.000Z",
    createdBy: "EMP001",
    createdAt: "2026-11-20T00:00:00.000Z",
    ...fields,
  };
  v.parse(shipmentHeaderRecordSchema, record);
  return record;
}
