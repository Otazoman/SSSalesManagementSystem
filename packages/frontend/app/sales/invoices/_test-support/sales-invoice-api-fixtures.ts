import * as v from "valibot";
import { salesInvoiceRecordSchema } from "shared/sales/invoices";
import type { SalesInvoiceRecord } from "../_types";

// 売上のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/sales/invoices.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const HEADER_DEFAULTS: Omit<SalesInvoiceRecord, "id"> = {
  title: null,
  partnerId: "P-1",
  salesOrderId: null,
  invoiceDate: "2026-11-01T00:00:00.000Z",
  status: "DRAFT",
  documentType: "SALE",
  originalInvoiceId: null,
  currentApprovalLayer: 0,
  approvalFlowId: null,
  totalAmount: 0,
  taxAmount: 0,
  memo: null,
  companyName: null,
  companyDepartment: null,
  companyAddress: null,
  companyTel: null,
  companyFax: null,
  paymentTerms: null,
  salesPersonEmployeeNumber: null,
  inputPersonEmployeeNumber: null,
  billingStatus: "UNBILLED",
  projectId: null,
  createdBy: "EMP001",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-11-01T00:00:00.000Z",
  // BUG-158: 承認待ちの変更申請(一覧・詳細の応答の項目。テストの既定は無し)
  hasPendingUpdateRequest: false,
  attachments: [],
};

/** GET /api/sales-invoices の1件(ヘッダー + 添付)。salesInvoiceRecordSchema に合わなければ例外 */
export function salesInvoiceRecordFixture(
  fields: Pick<SalesInvoiceRecord, "id"> & Partial<SalesInvoiceRecord>,
): SalesInvoiceRecord {
  const record: SalesInvoiceRecord = { ...HEADER_DEFAULTS, ...fields };
  v.parse(salesInvoiceRecordSchema, record);
  return record;
}
