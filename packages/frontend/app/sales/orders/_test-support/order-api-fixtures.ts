import * as v from "valibot";
import { salesOrderRecordSchema } from "shared/sales/orders";
import type { OrderRecord } from "../_types";

// 受注のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/sales/orders.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const HEADER_DEFAULTS: Omit<OrderRecord, "id"> = {
  title: null,
  partnerId: "P-1",
  sourceQuoteId: null,
  orderDate: "2026-11-01T00:00:00.000Z",
  status: "DRAFT",
  currentApprovalLayer: 0,
  approvalFlowId: null,
  totalAmount: 0,
  taxAmount: 0,
  memo: null,
  terms: null,
  companyName: null,
  companyDepartment: null,
  companyAddress: null,
  companyTel: null,
  companyFax: null,
  deliveryDate: null,
  deliveryPlace: null,
  deliveryDestinationId: null,
  paymentTerms: null,
  salesPersonEmployeeNumber: null,
  inputPersonEmployeeNumber: null,
  orderAcknowledgmentR2Path: null,
  shipmentStatus: "NOT_SHIPPED",
  prepaidAt: null,
  isPrepaid: false,
  transactionType: "NORMAL",
  projectId: null,
  createdBy: "EMP001",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-11-01T00:00:00.000Z",
  // BUG-158: 承認待ちの変更申請(一覧・詳細の応答の項目。テストの既定は無し)
  hasPendingUpdateRequest: false,
  attachments: [],
};

/** GET /api/sales-orders の1件(ヘッダー + 添付)。salesOrderRecordSchema に合わなければ例外 */
export function salesOrderRecordFixture(fields: Pick<OrderRecord, "id"> & Partial<OrderRecord>): OrderRecord {
  const record: OrderRecord = { ...HEADER_DEFAULTS, ...fields };
  v.parse(salesOrderRecordSchema, record);
  return record;
}
