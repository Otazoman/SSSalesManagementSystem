import type { CashReceiptListRecord } from "shared/sales/cash-receipts";

// 追加要望L-1-a: 単体入金の型。packages/shared/src/sales/cash-receipts.ts(backend の応答の定義)から作る
// (一覧の1件は返金した額(refundedAmount)つき)。画面で使う名前は今までどおり CashReceipt
export type CashReceipt = CashReceiptListRecord;

export interface PartnerLookup {
  id: string;
  name: string;
}

export interface BillingCandidate {
  id: string;
  partnerId: string;
  billingDate: string;
  totalAmount: number;
  reconciledAmount: number;
  reconciliationStatus: string;
}

export const METHOD_LABELS: Record<CashReceipt["method"], string> = {
  BANK_TRANSFER: "銀行振込",
  CASH: "現金",
  OTHER: "その他",
};

export interface CashReceiptFilters {
  partnerId: string;
  status: "all" | "UNLINKED" | "LINKED";
  startDate: string;
  endDate: string;
}
