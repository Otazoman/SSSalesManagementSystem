import * as v from "valibot";
import {
  purchaseOrderListResponseSchema,
  purchaseOrderRecordSchema,
} from "shared/purchase/orders";
import type { PurchaseOrderRecord } from "../orders/_types";

// 発注のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/purchase/orders.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const HEADER_DEFAULTS = {
  requestId: null,
  partnerId: null,
  orderDate: "2026-11-15T00:00:00.000Z",
  orderType: "NORMAL",
  currentApprovalLayer: 1,
  approvalFlowId: null,
  memo: null,
  paidAt: null,
  isPaid: false,
  transactionType: "NORMAL" as const,
  title: null,
  totalAmount: 0,
  taxAmount: 0,
  projectId: null,
  purchasePersonEmployeeNumber: null,
  inputPersonEmployeeNumber: null,
  companyName: null,
  companyDepartment: null,
  companyAddress: null,
  companyTel: null,
  companyFax: null,
  deliveryDate: null,
  deliveryPlace: null,
  deliveryPlaceAddress: null,
  deliveryLocationId: null,
  deliveryWarehouseId: null,
  isDirectShipment: false,
  directSalesOrderId: null,
  paymentTerms: null,
  orderDocumentR2Path: null,
  createdBy: "EMP001",
  createdAt: "2026-11-15T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-11-15T00:00:00.000Z",
};

/** 発注ヘッダー1件(一覧の要素の形、添付は空)。purchaseOrderRecordSchema に合わなければ例外 */
export function purchaseOrderHeaderFixture(
  fields: Pick<PurchaseOrderRecord, "id" | "status"> & Partial<PurchaseOrderRecord>,
): PurchaseOrderRecord {
  const record: PurchaseOrderRecord = {
    ...HEADER_DEFAULTS,
    // BUG-158: 承認待ちの変更申請(一覧・詳細の応答の項目。テストの既定は無し)
  hasPendingUpdateRequest: false,
  attachments: [],
    ...fields,
  };
  v.parse(purchaseOrderRecordSchema, record);
  return record;
}

/** GET /api/purchase-orders(一覧)の応答。purchaseOrderListResponseSchema に合わなければ例外 */
export function purchaseOrderListFixture(headers: PurchaseOrderRecord[]) {
  v.parse(purchaseOrderListResponseSchema, headers);
  return headers;
}
