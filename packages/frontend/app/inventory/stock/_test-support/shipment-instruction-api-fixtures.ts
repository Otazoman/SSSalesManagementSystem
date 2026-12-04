import * as v from "valibot";
import {
  shipmentInstructionHeaderRecordSchema,
  shipmentInstructionListResponseSchema,
  type ShipmentInstructionHeaderRecord,
} from "shared/inventory/shipment-instructions";

// 出荷指示のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/inventory/shipment-instructions.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const HEADER_DEFAULTS = {
  approvalFlowId: null,
  currentApprovalLayer: 1,
  instructionDocumentR2Path: null,
  salesOrderId: null,
  memo: null,
};

/** GET /api/shipment-instructions の1件(ヘッダー)。shipmentInstructionHeaderRecordSchema に合わなければ例外 */
export function shipmentInstructionHeaderFixture(
  fields: Pick<ShipmentInstructionHeaderRecord, "id" | "status"> & Partial<ShipmentInstructionHeaderRecord>,
): ShipmentInstructionHeaderRecord {
  const record: ShipmentInstructionHeaderRecord = {
    ...HEADER_DEFAULTS,
    partnerId: "P1",
    warehouseId: "WH-1",
    instructedShipDate: "2026-12-01T00:00:00.000Z",
    createdBy: "EMP001",
    createdAt: "2026-11-20T00:00:00.000Z",
    ...fields,
  };
  v.parse(shipmentInstructionHeaderRecordSchema, record);
  return record;
}

/** GET /api/shipment-instructions(一覧)の応答。shipmentInstructionListResponseSchema に合わなければ例外 */
export function shipmentInstructionListFixture(headers: ShipmentInstructionHeaderRecord[]) {
  const body = {
    data: headers,
    pagination: { page: 1, limit: 20, total: headers.length, totalPages: 1 },
  };
  v.parse(shipmentInstructionListResponseSchema, body);
  return body;
}
