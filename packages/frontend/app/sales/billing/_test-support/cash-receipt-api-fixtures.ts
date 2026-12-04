import * as v from "valibot";
import { cashReceiptListItemSchema, type CashReceiptListRecord } from "shared/sales/cash-receipts";

// 単体入金のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/sales/cash-receipts.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する)。

const AUDIT = {
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** GET /api/sales-cash-receipts の1件分(返金した額・監査列つき)。cashReceiptListItemSchema に合わなければ例外 */
export function cashReceiptFixture(overrides: Partial<CashReceiptListRecord> = {}): CashReceiptListRecord {
  const record: CashReceiptListRecord = {
    id: "CR-1",
    partnerId: "P-1",
    receiptDate: "2026-09-10T00:00:00.000Z",
    amount: 3000,
    method: "BANK_TRANSFER",
    memo: null,
    status: "UNLINKED",
    billingHeaderId: null,
    linkedAt: null,
    approvalStatus: "APPROVED",
    refundedAmount: 0,
    ...AUDIT,
    ...overrides,
  };
  v.parse(cashReceiptListItemSchema, record);
  return record;
}
