import * as v from "valibot";
import {
  paymentListResponseSchema,
  paymentRecordSchema,
} from "shared/purchase/payment";
import type { PaymentRecord } from "../payment/_types";

// 支払のテスト用の API 応答の作り方。作った値は必ず packages/shared/src/purchase/payment.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

const HEADER_DEFAULTS = {
  title: null,
  paymentDate: "2026-09-01T00:00:00.000Z",
  mode: "PER_TRANSACTION" as const,
  periodStart: null,
  periodEnd: null,
  memo: null,
  paymentType: "NORMAL" as const,
  orderId: null,
  createdBy: "EMP001",
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-09-01T00:00:00.000Z",
};

/** 支払1件(ヘッダー。一覧の要素・詳細の土台の形)。paymentRecordSchema に合わなければ例外 */
export function paymentHeaderFixture(
  fields: Pick<PaymentRecord, "id" | "partnerId" | "status" | "totalAmount" | "taxAmount"> & Partial<PaymentRecord>,
): PaymentRecord {
  const record: PaymentRecord = {
    ...HEADER_DEFAULTS,
    reconciledAmount: 0,
    reconciliationStatus: "UNRECONCILED",
    ...fields,
  };
  v.parse(paymentRecordSchema, record);
  return record;
}

/** GET /api/purchase-payments(一覧、配列の形)の応答。paymentListResponseSchema に合わなければ例外 */
export function paymentListFixture(headers: PaymentRecord[]) {
  v.parse(paymentListResponseSchema, headers);
  return headers;
}
