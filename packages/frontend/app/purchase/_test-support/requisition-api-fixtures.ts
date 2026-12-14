import * as v from "valibot";
import {
  purchaseRequisitionListResponseSchema,
  purchaseRequisitionRecordSchema,
} from "shared/purchase/requisitions";
import type { PurchaseRequisitionRecord, PurchaseRequisitionStatus } from "../requisitions/_types";

// 購買申請のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/purchase/requisitions.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const HEADER_DEFAULTS = {
  departmentSurrogateId: "dept-a",
  applicantId: "EMP001",
  requestType: "ONE_TIME" as const,
  currentApprovalLayer: 1,
  approvalFlowId: null,
  totalAmount: 0,
  memo: null,
  partnerId: null,
  partnerName: null,
  partnerInputType: null,
  projectId: null,
  inputPersonEmployeeNumber: null,
  taxAmount: null,
  isDirectShipment: false,
  directSalesOrderId: null,
  createdBy: "EMP001",
  createdAt: "2026-11-15T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-11-15T00:00:00.000Z",
};

/** 購買申請ヘッダー1件(一覧・詳細の headerの形)。purchaseRequisitionRecordSchema に合わなければ例外 */
export function requisitionHeaderFixture(
  fields: Pick<PurchaseRequisitionRecord, "id" | "title" | "status"> & Partial<PurchaseRequisitionRecord>,
): PurchaseRequisitionRecord {
  const record: PurchaseRequisitionRecord = {
    ...HEADER_DEFAULTS,
    // BUG-158: 承認待ちの変更申請(一覧・詳細の応答の項目。テストの既定は無し)
  hasPendingUpdateRequest: false,
  attachments: [],
    ...fields,
  };
  v.parse(purchaseRequisitionRecordSchema, record);
  return record;
}

/** GET /api/purchase-requisitions(一覧、配列の形)の応答。purchaseRequisitionListResponseSchema に合わなければ例外 */
export function requisitionListFixture(headers: PurchaseRequisitionRecord[]) {
  v.parse(purchaseRequisitionListResponseSchema, headers);
  return headers;
}

export type { PurchaseRequisitionStatus };
