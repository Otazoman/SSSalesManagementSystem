import * as v from "valibot";
import { refundRecordSchema } from "shared/sales/refunds";
import { purchaseRefundRecordSchema } from "shared/purchase/refunds";
import type { RefundRecord } from "../refunds";

// 返金のテスト用の API 応答の作り方。作った値は必ず packages/shared の応答の定義(売上側・仕入側)で検査する
// (得意先への返金は TO_CUSTOMER、仕入先からの返金は FROM_SUPPLIER で、検査する定義を分ける)。

const AUDIT = {
  createdBy: "EMP001",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

/** GET /api/sales-refunds・/api/purchase-refunds の1件。対応する応答の定義に合わなければ例外 */
export function refundFixture(fields: Pick<RefundRecord, "id" | "direction"> & Partial<RefundRecord>): RefundRecord {
  const record: RefundRecord = {
    partnerId: "P-1",
    refundDate: "2026-11-05T00:00:00.000Z",
    amount: 1000,
    method: "BANK_TRANSFER",
    memo: null,
    sourceType: fields.direction === "TO_CUSTOMER" ? "BILLING" : "PAYMENT",
    sourceId: "SRC-1",
    approvalStatus: "APPROVED",
    ...AUDIT,
    ...fields,
  };
  if (record.direction === "TO_CUSTOMER") v.parse(refundRecordSchema, record);
  else v.parse(purchaseRefundRecordSchema, record);
  return record;
}
