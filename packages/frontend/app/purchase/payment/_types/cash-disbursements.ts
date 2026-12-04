import type { CashDisbursementRecord } from "shared/purchase/cash-disbursements";

// REQ-030 手順3b: 単体支払(支払を介さない支払。後から支払へ紐づけて消込する)。単体入金(sales/billing/_types/cash-receipts.ts)と同じ形
// 単体支払1件の形は packages/shared/src/purchase/cash-disbursements.ts(API の応答と同じ定義)から取る。
// 一覧の応答は refundedAmount(返金してもらった額)を添える。詳細・登録の応答には無いことがあるため optional
export type CashDisbursement = CashDisbursementRecord & {
  refundedAmount?: number;
};

export interface PartnerLookup {
  id: string;
  name: string;
}

export interface PaymentCandidate {
  id: string;
  partnerId: string;
  paymentDate: string;
  totalAmount: number;
  reconciledAmount: number;
  reconciliationStatus: string;
}

export const METHOD_LABELS: Record<CashDisbursement["method"], string> = {
  BANK_TRANSFER: "銀行振込",
  CASH: "現金",
  OTHER: "その他",
};

export interface CashDisbursementFilters {
  partnerId: string;
  status: "all" | "UNLINKED" | "LINKED";
  startDate: string;
  endDate: string;
}
