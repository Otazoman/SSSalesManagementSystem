// 支払・入金・返金・消込の承認のプレビューの設定。preview-specs.ts から組み立てる。
import { AUDIT_HIDDEN, ITEM_HIDDEN } from "./preview-specs-common";
import type { PreviewSpec } from "./preview-specs-types";

export const PAYMENT_PREVIEW_SPECS: Record<string, PreviewSpec> = {
  // REQ-026: 支払(支払管理。承認されると支払の記録・総合振込データの対象になる)
  purchase_payment: {
    table: "paymentHeaders",
    header: {
      id: { label: "支払番号" },
      title: { label: "件名" },
      partnerId: { label: "支払先", ref: "partner" },
      paymentDate: { label: "支払予定日", format: "date" },
      mode: { label: "支払の種類", options: { PER_TRANSACTION: "都度支払", PERIODIC: "締め支払" } },
      // REQ-030 手順6
      paymentType: { label: "支払の種別", options: { NORMAL: "通常", ADVANCE: "前払の支払" } },
      orderId: { label: "前払の支払の元の発注番号" },
      periodStart: { label: "対象期間(開始)", format: "date" },
      periodEnd: { label: "対象期間(終了)", format: "date" },
      totalAmount: { label: "合計金額(税込)", format: "currency" },
      taxAmount: { label: "消費税額", format: "currency" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: {
      ...AUDIT_HIDDEN,
      status: "伝票の状態(申請の状態として別に出す)",
      reconciledAmount: "支払の消込額(支払の記録で決まる。承認の時点では0円)",
      reconciliationStatus: "消込の状況(支払の記録で決まる)",
    },
    items: {
      table: "paymentHeaderItems",
      columns: {
        purchaseRecognitionId: { label: "仕入番号" },
        itemReceiptId: { label: "検収(入庫)番号" },
        itemName: { label: "品名(手入力の行)" },
        amount: { label: "金額(税込)", format: "currency" },
        taxAmount: { label: "消費税額", format: "currency" },
      },
      hidden: { ...ITEM_HIDDEN, paymentHeaderId: "支払番号(ヘッダーに出す)" },
    },
  },

  // REQ-018: 請求への入金(sales/billing の入金消込)
  sales_payment_receipts: {
    table: "paymentReceipts",
    header: {
      billingHeaderId: { label: "請求番号" },
      billingTitle: { label: "請求の件名" },
      partnerId: { label: "取引先", ref: "partner" },
      receivedDate: { label: "入金日", format: "date" },
      amount: { label: "入金額", format: "currency" },
      // REQ-030 手順4a: 不足を消込に含めた差額と理由
      adjustmentAmount: { label: "差額(消込に含める)", format: "currency" },
      adjustmentReason: { label: "差額の理由", options: { FEE: "振込手数料", DISCOUNT: "値引", OTHER: "その他" } },
      method: { label: "入金方法", options: { BANK_TRANSFER: "銀行振込", CASH: "現金", OTHER: "その他" } },
      memo: { label: "摘要", format: "multiline" },
      cashReceiptId: { label: "元の単体入金" },
      reconciledById: { label: "記録した人", ref: "employee" },
      reconciledAt: { label: "記録の日時", format: "date" },
    },
    hidden: {
      id: "入金の内部番号",
      approvalStatus: "承認の状態(申請の状態として別に出す)",
    },
  },

  // REQ-018: 単体入金(sales/billing の入金タブ)
  sales_cash_receipts: {
    table: "cashReceipts",
    header: {
      id: { label: "入金番号" },
      partnerId: { label: "取引先", ref: "partner" },
      receiptDate: { label: "入金日", format: "date" },
      amount: { label: "入金額", format: "currency" },
      method: { label: "入金方法", options: { BANK_TRANSFER: "銀行振込", CASH: "現金", OTHER: "その他" } },
      memo: { label: "摘要", format: "multiline" },
    },
    hidden: {
      ...AUDIT_HIDDEN,
      status: "請求への紐づけの状況(承認の後に紐づける)",
      billingHeaderId: "紐づけた請求(承認の後に紐づける)",
      linkedAt: "紐づけた日時(承認の後に紐づける)",
      approvalStatus: "承認の状態(申請の状態として別に出す)",
    },
  },

  // REQ-030 手順4a: 得意先への返金(sales/billing の返金タブ)
  sales_refunds: {
    table: "refunds",
    header: {
      id: { label: "返金番号" },
      partnerId: { label: "取引先", ref: "partner" },
      refundDate: { label: "返金日", format: "date" },
      amount: { label: "返金額", format: "currency" },
      method: { label: "返金方法", options: { BANK_TRANSFER: "銀行振込", CASH: "現金", OTHER: "その他" } },
      sourceType: { label: "元の伝票の種類", options: { CASH_RECEIPT: "単体入金", BILLING: "請求", CASH_DISBURSEMENT: "単体支払", PAYMENT: "支払" } },
      sourceId: { label: "元の伝票" },
      memo: { label: "摘要", format: "multiline" },
    },
    hidden: {
      ...AUDIT_HIDDEN,
      direction: "返金の向き(得意先へ)",
      approvalStatus: "承認の状態(申請の状態として別に出す)",
    },
  },

  // REQ-030 手順4b: 仕入先からの返金(purchase/payment の返金タブ)
  purchase_refunds: {
    table: "refunds",
    header: {
      id: { label: "返金番号" },
      partnerId: { label: "取引先", ref: "partner" },
      refundDate: { label: "返金日", format: "date" },
      amount: { label: "返金額", format: "currency" },
      method: { label: "返金方法", options: { BANK_TRANSFER: "銀行振込", CASH: "現金", OTHER: "その他" } },
      sourceType: { label: "元の伝票の種類", options: { CASH_RECEIPT: "単体入金", BILLING: "請求", CASH_DISBURSEMENT: "単体支払", PAYMENT: "支払" } },
      sourceId: { label: "元の伝票" },
      memo: { label: "摘要", format: "multiline" },
    },
    hidden: {
      ...AUDIT_HIDDEN,
      direction: "返金の向き(仕入先から)",
      approvalStatus: "承認の状態(申請の状態として別に出す)",
    },
  },

  // REQ-030 手順3b: 単体支払(purchase/payment の単体支払タブ)
  purchase_cash_disbursements: {
    table: "cashDisbursements",
    header: {
      id: { label: "単体支払の番号" },
      partnerId: { label: "取引先", ref: "partner" },
      disbursementDate: { label: "支払日", format: "date" },
      amount: { label: "支払額", format: "currency" },
      method: { label: "支払方法", options: { BANK_TRANSFER: "銀行振込", CASH: "現金", OTHER: "その他" } },
      memo: { label: "摘要", format: "multiline" },
    },
    hidden: {
      ...AUDIT_HIDDEN,
      status: "支払への紐づけの状況(承認の後に紐づける)",
      paymentHeaderId: "紐づけた支払(承認の後に紐づける)",
      linkedAt: "紐づけた日時(承認の後に紐づける)",
      approvalStatus: "承認の状態(申請の状態として別に出す)",
    },
  },

  // REQ-018: 支払の消込(purchase/payment)
  purchase_payment_disbursements: {
    table: "paymentDisbursements",
    header: {
      paymentHeaderId: { label: "支払番号" },
      paymentTitle: { label: "支払の件名" },
      partnerId: { label: "取引先", ref: "partner" },
      paidDate: { label: "支払日", format: "date" },
      amount: { label: "支払額", format: "currency" },
      // REQ-030 手順4b: 不足を消込に含めた差額と理由
      adjustmentAmount: { label: "差額(消込に含める)", format: "currency" },
      adjustmentReason: { label: "差額の理由", options: { FEE: "振込手数料", DISCOUNT: "値引", OTHER: "その他" } },
      method: { label: "支払方法", options: { BANK_TRANSFER: "銀行振込", CASH: "現金", OTHER: "その他" } },
      memo: { label: "摘要", format: "multiline" },
      reconciledById: { label: "記録した人", ref: "employee" },
      reconciledAt: { label: "記録の日時", format: "date" },
    },
    hidden: {
      id: "支払の消込の内部番号",
      cashDisbursementId: "単体支払の紐づけで作った時の単体支払(REQ-030 手順3b)",
      approvalStatus: "承認の状態(申請の状態として別に出す)",
    },
  },
};
