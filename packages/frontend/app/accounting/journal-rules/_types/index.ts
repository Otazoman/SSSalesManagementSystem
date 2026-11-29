export type JournalEventType =
  | "PREPAYMENT"
  | "PURCHASE"
  | "ADVANCE_RECEIPT"
  | "SALES"
  | "RECEIPT"
  | "DISBURSEMENT"
  // REQ-030 手順3: 単体入金(現金預金 / 仮受金)と、単体入金を請求へ紐づけた時の振替(仮受金 / 売掛金)
  | "TEMPORARY_RECEIPT"
  | "TEMPORARY_RECEIPT_CLEARING"
  // REQ-030 手順3b: 単体支払(仮払金 / 現金預金)と、単体支払を支払へ紐づけた時の振替(買掛金 / 仮払金)
  | "TEMPORARY_PAYMENT"
  | "TEMPORARY_PAYMENT_CLEARING"
  // REQ-030 手順4a: 入金の差額(理由ごとの勘定 / 売掛金)と、返金(得意先へ)
  | "RECEIPT_ADJUSTMENT"
  | "REFUND_TO_CUSTOMER"
  // REQ-030 手順4b: 支払の差額(買掛金 / 理由ごとの勘定)と、返金(仕入先から)
  | "DISBURSEMENT_ADJUSTMENT"
  | "REFUND_FROM_SUPPLIER";

export type VariableAccountPriority = "ITEM_MASTER_FIRST" | "HEADER_FIRST";

// V-5: 仕訳の組(借方〇〇/貸方〇〇)ごとの科目。組の種類はバックエンドが事象ごとに固定で返す
export type JournalPatternLineKind = "BODY" | "TAX" | "ADVANCE";

export interface JournalPostingPattern {
  documentType: string;
  lineKind: JournalPatternLineKind;
  // true の場合は品目マスタ(明細)の科目を使い、無い場合に accountCode を使う
  debitFromItem: boolean;
  debitAccountCode: string | null;
  creditFromItem: boolean;
  creditAccountCode: string | null;
  // REQ-030 手順4a: 税込の金額から消費税を分ける組(入金の差額の本体)の税の区分
  taxCategoryCode?: string | null;
}

export interface TaxCategoryLookup {
  code: string;
  name: string;
  taxRate: number;
}

export interface JournalPostingRuleRecord {
  eventType: JournalEventType;
  variableAccountPriority: VariableAccountPriority;
  variableAccountFallbackCode: string | null;
  prepaidAccountCode: string | null;
  advanceReceivedAccountCode: string | null;
  cashAccountCode: string | null;
  payableAccountCode: string | null;
  receivableAccountCode: string | null;
  taxAccountCode: string | null;
  enabled: boolean;
  memo: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
  patterns: JournalPostingPattern[];
}

export interface AccountLookup {
  code: string;
  name: string;
}
