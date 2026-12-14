import * as v from "valibot";
import {
  purchaseRecognitionListResponseSchema,
  purchaseRecognitionRecordSchema,
} from "shared/purchase/recognitions";
import type { PurchaseRecognitionRecord } from "../receipts/_types";

// 仕入のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/purchase/recognitions.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const HEADER_DEFAULTS = {
  title: null,
  orderId: null,
  recognitionDate: "2026-11-01T00:00:00.000Z",
  documentType: "PURCHASE" as const,
  originalRecognitionId: null,
  totalAmount: 0,
  taxAmount: 0,
  memo: null,
  // 自社の情報(登録時点の控え)。応答の定義(purchaseRecognitionRecordSchema)の必須項目
  companyName: null,
  companyDepartment: null,
  companyAddress: null,
  companyTel: null,
  companyFax: null,
  paymentTerms: null,
  purchasePersonEmployeeNumber: null,
  inputPersonEmployeeNumber: null,
  paymentStatus: "UNPAID",
  projectId: null,
  createdBy: "EMP001",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

/** 仕入1件(伝票ヘッダー。一覧の要素の形、添付は空)。purchaseRecognitionRecordSchema に合わなければ例外 */
export function recognitionHeaderFixture(
  fields: Pick<PurchaseRecognitionRecord, "id" | "partnerId" | "status"> & Partial<PurchaseRecognitionRecord>,
): PurchaseRecognitionRecord {
  const record: PurchaseRecognitionRecord = {
    ...HEADER_DEFAULTS,
    // BUG-158: 承認待ちの変更申請(一覧・詳細の応答の項目。テストの既定は無し)
  hasPendingUpdateRequest: false,
  attachments: [],
    ...fields,
  };
  v.parse(purchaseRecognitionRecordSchema, record);
  return record;
}

/** GET /api/purchase-recognitions(一覧、配列の形)の応答。purchaseRecognitionListResponseSchema に合わなければ例外 */
export function recognitionListFixture(headers: PurchaseRecognitionRecord[]) {
  v.parse(purchaseRecognitionListResponseSchema, headers);
  return headers;
}
