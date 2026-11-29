export type BillingMode = "PER_TRANSACTION" | "PERIODIC";
// REQ-017: 承認申請中(PENDING_APPROVAL)・承認済み(APPROVED)は、請求の承認が ON の時だけ使う
export type BillingStatus = "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "ISSUED";
export type ReconciliationStatus = "UNRECONCILED" | "PARTIALLY_RECONCILED" | "RECONCILED";
export type PaymentReceiptMethod = "BANK_TRANSFER" | "CASH" | "OTHER";

export interface BillingRecord {
  id: string;
  partnerId: string;
  title: string | null;
  billingDate: string;
  mode: BillingMode;
  periodStart?: string | null;
  periodEnd?: string | null;
  status: BillingStatus;
  totalAmount: number;
  taxAmount: number;
  reconciledAmount: number;
  reconciliationStatus: ReconciliationStatus;
  invoicePdfR2Path?: string | null;
  memo?: string | null;
}

// K-4-2: 消込画面で展開表示する売上明細行(sales_invoice_itemsの一部)
export interface BillingInvoiceLineItem {
  id: string;
  salesInvoiceId: string;
  itemId: string | null;
  itemName: string | null;
  quantity: number;
  unitPrice: number;
  amount: number;
  unitCode: string | null;
  taxCategoryCode: string | null;
}

export interface BillingItemDetail {
  id: string;
  billingHeaderId: string;
  salesInvoiceId: string | null;
  amount: number;
  taxAmount: number;
  sortOrder: number;
  // K-4-3: 完全手動入力行(salesInvoiceIdがnull)の場合はnull
  salesInvoice: {
    id: string;
    title: string | null;
    invoiceDate: string;
    totalAmount: number;
    taxAmount: number;
  } | null;
  // K-4-2: 対象売上の明細行一覧(展開表示用)。手動入力行では常に空配列
  invoiceItems: BillingInvoiceLineItem[];
  // K-4-3: 完全手動入力行の明細(salesInvoiceIdがnullの場合のみ設定)
  itemName?: string | null;
  quantity?: number | null;
  unitPrice?: number | null;
  taxCategoryCode?: string | null;
}

export interface PaymentReceiptRecord {
  id: string;
  billingHeaderId: string;
  receivedDate: string;
  amount: number;
  method: PaymentReceiptMethod;
  memo?: string | null;
  reconciledById: string;
  reconciledAt: string;
  // REQ-018: 承認の状態(承認済みだけが消込額に入る)。REQ-030 手順2: PENDING_DELETION は取消申請中(取消が承認されるまで消込額に入る)
  approvalStatus?: "PENDING" | "APPROVED" | "REMANDED" | "PENDING_DELETION";
  // 単体入金の紐づけで作った入金なら、その単体入金の番号(請求の画面からは取り消せない。単体入金の一覧で紐づけを解除する)
  cashReceiptId?: string | null;
  // REQ-030 手順4a: 不足を消込に含めた差額(税込)と理由
  adjustmentAmount?: number;
  adjustmentReason?: AdjustmentReason | null;
}

// REQ-030 手順4a: 入金の差額の理由(振込手数料・値引・その他)
export type AdjustmentReason = "FEE" | "DISCOUNT" | "OTHER";
export const ADJUSTMENT_REASON_LABELS: Record<AdjustmentReason, string> = {
  FEE: "振込手数料",
  DISCOUNT: "値引",
  OTHER: "その他",
};

// REQ-030 手順4a: 得意先への返金(単体入金・合計がマイナスの請求とつなぐ)
export interface RefundRecord {
  id: string;
  direction: "TO_CUSTOMER" | "FROM_SUPPLIER";
  partnerId: string;
  refundDate: string;
  amount: number;
  method: PaymentReceiptMethod;
  memo?: string | null;
  sourceType: "CASH_RECEIPT" | "BILLING";
  sourceId: string;
  approvalStatus?: "PENDING" | "APPROVED" | "REMANDED";
}

export interface RefundPayload {
  sourceType: "CASH_RECEIPT" | "BILLING";
  sourceId: string;
  refundDate: string;
  amount: number;
  method: string;
  memo?: string;
}

export interface BillingDetail extends BillingRecord {
  items: BillingItemDetail[];
  paymentReceipts: PaymentReceiptRecord[];
  // REQ-030 手順4a: この請求(合計がマイナス)への返金
  refunds?: RefundRecord[];
}

export interface UnbilledSalesInvoice {
  id: string;
  title: string | null;
  partnerId: string;
  invoiceDate: string;
  status: string;
  billingStatus: string;
  // BUG-057: SALE以外(RETURN/DISCOUNT/CORRECTION)は赤伝。選択合計から差し引く
  documentType?: string;
  totalAmount: number;
  taxAmount: number;
}

export interface PartnerMaster {
  id: string;
  name: string;
  type?: string;
}

// K-4-3: 完全手動入力の明細行で使う税区分マスタ(sales/invoices/_types/index.tsと同型)
export interface TaxCategoryLookup {
  code: string;
  name: string;
  taxType: "EXEMPT" | "STANDARD" | "VARIABLE";
  taxRate: number;
}
