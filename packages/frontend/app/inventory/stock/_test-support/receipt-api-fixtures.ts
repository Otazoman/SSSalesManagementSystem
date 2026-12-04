import * as v from "valibot";
import {
  receiptDetailResponseSchema,
  receiptHeaderRecordSchema,
  receiptItemRecordSchema,
  receiptListResponseSchema,
  type ReceiptHeaderRecord,
  type ReceiptItemRecord,
} from "shared/inventory/receipts";

// 入庫のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/inventory/receipts.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const HEADER_DEFAULTS = {
  orderId: null,
  partnerId: null,
  receiptInstructionId: null,
  supplierInvoiceNumber: null,
  sourceWarehouseId: null,
  attachmentR2Path: null,
  currentApprovalLayer: 1,
  approvalFlowId: null,
  memo: null,
};

/** GET /api/stock-receipts の1件(ヘッダー)。receiptHeaderRecordSchema に合わなければ例外 */
export function receiptHeaderFixture(
  fields: Pick<ReceiptHeaderRecord, "id" | "status"> & Partial<ReceiptHeaderRecord>,
): ReceiptHeaderRecord {
  const record: ReceiptHeaderRecord = {
    ...HEADER_DEFAULTS,
    receivedDate: "2026-11-20T00:00:00.000Z",
    createdBy: "EMP001",
    createdAt: "2026-11-20T00:00:00.000Z",
    ...fields,
  };
  v.parse(receiptHeaderRecordSchema, record);
  return record;
}

/** 入庫明細1件。receiptItemRecordSchema に合わなければ例外 */
export function receiptItemFixture(
  fields: Pick<ReceiptItemRecord, "id" | "itemId" | "warehouseId" | "locationId" | "receivedQuantity" | "accountCode"> &
    Partial<ReceiptItemRecord>,
): ReceiptItemRecord {
  const record: ReceiptItemRecord = {
    receiptHeaderId: null,
    orderItemId: null,
    lotNumber: "NONE",
    inspectionStatus: "PASSED",
    inspectionMemo: null,
    actualProductPhotoR2Path: null,
    itemAttachmentR2Path: null,
    qrCodeKey: null,
    memo: null,
    stockTransferItemId: null,
    ...fields,
  };
  v.parse(receiptItemRecordSchema, record);
  return record;
}

/** GET /api/stock-receipts(一覧)の応答。receiptListResponseSchema に合わなければ例外 */
export function receiptListFixture(headers: ReceiptHeaderRecord[]) {
  const body = {
    data: headers,
    pagination: { page: 1, limit: 20, total: headers.length, totalPages: 1 },
  };
  v.parse(receiptListResponseSchema, body);
  return body;
}

/** GET /api/stock-receipts/:id(詳細)の応答。receiptDetailResponseSchema に合わなければ例外 */
export function receiptDetailFixture(header: ReceiptHeaderRecord, items: ReceiptItemRecord[]) {
  const body = { header, items, attachments: [] };
  v.parse(receiptDetailResponseSchema, body);
  return body;
}
