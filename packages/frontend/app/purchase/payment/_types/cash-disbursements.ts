// REQ-030 手順3b: 単体支払(支払を介さない支払。後から支払へ紐づけて消込する)。単体入金(sales/billing/_types/cash-receipts.ts)と同じ形
export interface CashDisbursement {
  id: string;
  partnerId: string;
  disbursementDate: string;
  amount: number;
  method: "BANK_TRANSFER" | "CASH" | "OTHER";
  memo: string | null;
  status: "UNLINKED" | "LINKED";
  paymentHeaderId: string | null;
  linkedAt: string | null;
  // 承認の状態(支払消込の承認。承認済みだけを支払へ紐づけられる)
  approvalStatus?: "PENDING" | "APPROVED" | "REMANDED";
  // REQ-030 手順4b: 返金してもらった額(承認申請中を含む)。返してもらっていない残りだけを支払へ紐づけ・返金を登録できる
  refundedAmount?: number;
}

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
