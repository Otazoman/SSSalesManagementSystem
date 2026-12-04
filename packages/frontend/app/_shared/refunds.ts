// REQ-030 手順4a・4b: 返金(得意先へ・仕入先から)。元の伝票とつなぐ
// 返金1件の形は packages/shared の応答の定義(売上側・仕入側)から作る。direction / approvalStatus は実際の値に絞る。
import type { RefundRecord as SalesRefundRecord } from "shared/sales/refunds";

export type RefundSourceType = "CASH_RECEIPT" | "BILLING" | "CASH_DISBURSEMENT" | "PAYMENT";

export type RefundDirection = "TO_CUSTOMER" | "FROM_SUPPLIER";

export type RefundApprovalStatus = "PENDING" | "APPROVED" | "REMANDED";

export type RefundRecord = Omit<SalesRefundRecord, "direction" | "sourceType" | "approvalStatus" | "method"> & {
  direction: RefundDirection;
  sourceType: RefundSourceType;
  approvalStatus: RefundApprovalStatus;
  method: "BANK_TRANSFER" | "CASH" | "OTHER";
};

export interface RefundPayload {
  sourceType: RefundSourceType;
  sourceId: string;
  refundDate: string;
  amount: number;
  method: string;
  memo?: string;
}
export const REFUND_SOURCE_LABELS: Record<RefundSourceType, string> = {
  CASH_RECEIPT: "単体入金",
  BILLING: "請求",
  CASH_DISBURSEMENT: "単体支払",
  PAYMENT: "支払",
};

// 自動で作る仕訳(画面の説明用)
export const REFUND_JOURNAL_LABELS: Record<RefundSourceType, string> = {
  CASH_RECEIPT: "仮受金 / 現金預金",
  BILLING: "売掛金 / 現金預金",
  CASH_DISBURSEMENT: "現金預金 / 仮払金",
  PAYMENT: "現金預金 / 買掛金",
};
