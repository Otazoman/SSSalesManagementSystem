import * as v from "valibot";
import { quoteRecordSchema } from "shared/sales/quotes";
import type { QuoteRecord } from "../_types";

// 見積のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/sales/quotes.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const HEADER_DEFAULTS: Omit<QuoteRecord, "id"> = {
  title: null,
  partnerId: "P-1",
  customerId: "P-1",
  quoteDate: "2026-11-01T00:00:00.000Z",
  validUntil: null,
  status: "DRAFT",
  lostDate: null,
  lostReason: null,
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
  paymentTerms: null,
  salesPersonEmployeeNumber: null,
  inputPersonEmployeeNumber: null,
  projectId: null,
  createdBy: "EMP001",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-11-01T00:00:00.000Z",
  // BUG-158: 承認待ちの変更申請(一覧・詳細の応答の項目。テストの既定は無し)
  hasPendingUpdateRequest: false,
  attachments: [],
};

/** GET /api/quotes の1件(ヘッダー + 添付)。quoteRecordSchema に合わなければ例外 */
export function quoteRecordFixture(fields: Pick<QuoteRecord, "id"> & Partial<QuoteRecord>): QuoteRecord {
  const record: QuoteRecord = { ...HEADER_DEFAULTS, ...fields };
  v.parse(quoteRecordSchema, record);
  return record;
}
