// 伝票を選んで仕訳にする機能の、伝票種別(JournalSourceKind)の定義・表示名・一覧の条件の型。
// 種別ごとの journal_posting_events の sourceType・会計事象・表示名は JOURNAL_SOURCE_DEFINITIONS にまとめる。

export const JOURNAL_SOURCE_KINDS = [
  "purchase_order",
  "sales_order",
  "sales_invoice",
  "purchase_recognition",
  "payment_receipt",
  "payment_disbursement",
  "cash_receipt",
  // REQ-030 手順3: 単体入金を請求へ紐づけた時の振替(仮受金 / 売掛金)。紐づけた時に自動で起こし、起こせなかった時だけここから作る
  "cash_receipt_link",
  // REQ-030 手順3b: 単体支払(仮払金 / 現金預金)と、支払へ紐づけた時の振替(買掛金 / 仮払金)
  "cash_disbursement",
  "cash_disbursement_link",
  // REQ-030 手順4a: 入金の差額(理由ごとの勘定 / 売掛金)と、返金(得意先へ)
  "payment_receipt_adjustment",
  "refund_to_customer",
  // REQ-030 手順4b: 支払の差額(買掛金 / 理由ごとの勘定)と、返金(仕入先から)
  "payment_disbursement_adjustment",
  "refund_from_supplier",
] as const;
export type JournalSourceKind = (typeof JOURNAL_SOURCE_KINDS)[number];

// 種別ごとの、journal_posting_eventsのsourceType・会計事象・表示名
export const JOURNAL_SOURCE_DEFINITIONS: Record<
  JournalSourceKind,
  {
    sourceType: string;
    eventType:
      | "PREPAYMENT"
      | "ADVANCE_RECEIPT"
      | "SALES"
      | "PURCHASE"
      | "RECEIPT"
      | "DISBURSEMENT"
      | "TEMPORARY_RECEIPT"
      | "TEMPORARY_RECEIPT_CLEARING"
      | "TEMPORARY_PAYMENT"
      | "TEMPORARY_PAYMENT_CLEARING"
      | "RECEIPT_ADJUSTMENT"
      | "REFUND_TO_CUSTOMER"
      | "DISBURSEMENT_ADJUSTMENT"
      | "REFUND_FROM_SUPPLIER";
    label: string;
  }
> = {
  purchase_order: { sourceType: "purchase_order", eventType: "PREPAYMENT", label: "前払(発注)" },
  sales_order: { sourceType: "sales_order", eventType: "ADVANCE_RECEIPT", label: "前受(受注)" },
  sales_invoice: { sourceType: "sales_invoice", eventType: "SALES", label: "売上" },
  purchase_recognition: { sourceType: "purchase_recognition", eventType: "PURCHASE", label: "仕入" },
  payment_receipt: { sourceType: "payment_receipt", eventType: "RECEIPT", label: "入金(入金消込)" },
  payment_disbursement: { sourceType: "payment_disbursement", eventType: "DISBURSEMENT", label: "支払(支払消込)" },
  // REQ-030 手順3: 単体入金は仮受金で計上する(以前は前受金。既に前受金で作った仕訳はそのまま)
  cash_receipt: { sourceType: "cash_receipt", eventType: "TEMPORARY_RECEIPT", label: "仮受(単体入金)" },
  cash_receipt_link: {
    sourceType: "cash_receipt_link",
    eventType: "TEMPORARY_RECEIPT_CLEARING",
    label: "仮受の振替(単体入金の紐づけ)",
  },
  cash_disbursement: { sourceType: "cash_disbursement", eventType: "TEMPORARY_PAYMENT", label: "仮払(単体支払)" },
  payment_receipt_adjustment: {
    sourceType: "payment_receipt_adjustment",
    eventType: "RECEIPT_ADJUSTMENT",
    label: "入金の差額",
  },
  refund_to_customer: { sourceType: "refund", eventType: "REFUND_TO_CUSTOMER", label: "返金(得意先へ)" },
  payment_disbursement_adjustment: {
    sourceType: "payment_disbursement_adjustment",
    eventType: "DISBURSEMENT_ADJUSTMENT",
    label: "支払の差額",
  },
  refund_from_supplier: { sourceType: "refund", eventType: "REFUND_FROM_SUPPLIER", label: "返金(仕入先から)" },
  cash_disbursement_link: {
    sourceType: "cash_disbursement_link",
    eventType: "TEMPORARY_PAYMENT_CLEARING",
    label: "仮払の振替(単体支払の紐づけ)",
  },
};

export interface JournalSourceCandidate {
  kind: JournalSourceKind;
  sourceRefId: string;
  eventType: string;
  date: Date;
  partnerId: string | null;
  partnerName: string | null;
  amount: number;
  description: string;
  // 売上・仕入のみ。伝票の区分(SALE/RETURN/DISCOUNT/CORRECTION、PURCHASE/…)
  documentType?: string;
}

export interface ListJournalSourcesQuery {
  startDate?: string; // 日付(この日以降)
  endDate?: string; // 日付(この日まで)
  partnerId?: string;
  limit?: number;
}

// 売上・仕入の区分の表示名(仕訳の摘要にも使う)
export const SALES_DOCUMENT_LABEL: Record<string, string> = {
  SALE: "売上",
  RETURN: "返品",
  DISCOUNT: "値引",
  CORRECTION: "赤伝(訂正)",
};
export const PURCHASE_DOCUMENT_LABEL: Record<string, string> = {
  PURCHASE: "仕入",
  RETURN: "返品",
  DISCOUNT: "値引",
  CORRECTION: "赤伝(訂正)",
};

// 仕訳にする前に、選んだ1件の伝票の日付・金額・摘要などを調べた結果(仕訳にできない理由は excludedReason に入れる)
export type JournalSourceForPosting = {
  date: Date;
  amount: number;
  description: string;
  projectId?: string | null;
  excludedReason?: string;
  // REQ-030 手順4a: 仕訳ルールの組の区分(入金の差額の理由、返金の元の伝票)
  documentType?: string;
} | null;
