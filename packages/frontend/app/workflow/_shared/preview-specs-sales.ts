// 販売の伝票の承認のプレビューの設定(見積・受注・売上・請求)。preview-specs.ts から組み立てる。
import { AUDIT_HIDDEN, APPROVAL_HIDDEN, SAVE_ONLY_HIDDEN, ITEM_HIDDEN, COMPANY_FIELDS, SALES_ITEM_COLUMNS } from "./preview-specs-common";
import type { PreviewSpec } from "./preview-specs-types";

export const SALES_PREVIEW_SPECS: Record<string, PreviewSpec> = {
  // 見積(sales/quotes)
  sales_quotes: {
    table: "quotes",
    header: {
      id: { label: "見積番号" },
      title: { label: "件名" },
      partnerId: { label: "得意先", ref: "partner" },
      quoteDate: { label: "見積作成日", format: "date" },
      validUntil: { label: "有効期限", format: "date" },
      projectId: { label: "プロジェクト", ref: "project" },
      salesPersonEmployeeNumber: { label: "自社担当者", ref: "employee" },
      inputPersonEmployeeNumber: { label: "入力者", ref: "employee" },
      ...COMPANY_FIELDS,
      deliveryDate: { label: "納期" },
      deliveryPlace: { label: "納品場所" },
      paymentTerms: { label: "支払条件" },
      terms: { label: "取引条件", format: "multiline" },
      totalAmount: { label: "合計金額(税込)", format: "currency" },
      taxAmount: { label: "消費税額", format: "currency" },
      memo: { label: "備考", format: "multiline" },
      // REQ-015
      lostDate: { label: "失注日", format: "date" },
      lostReason: { label: "失注理由", format: "multiline" },
    },
    hidden: { ...AUDIT_HIDDEN, ...APPROVAL_HIDDEN, ...SAVE_ONLY_HIDDEN },
    items: {
      table: "quoteItems",
      columns: SALES_ITEM_COLUMNS,
      hidden: { ...ITEM_HIDDEN, quoteId: "見積番号(ヘッダーに出す)" },
    },
  },

  // 受注(sales/orders)
  sales_orders: {
    table: "salesOrders",
    header: {
      id: { label: "受注番号" },
      title: { label: "件名" },
      partnerId: { label: "得意先", ref: "partner" },
      sourceQuoteId: { label: "元の見積番号" },
      orderDate: { label: "受注日", format: "date" },
      projectId: { label: "プロジェクト", ref: "project" },
      salesPersonEmployeeNumber: { label: "自社担当者", ref: "employee" },
      inputPersonEmployeeNumber: { label: "入力者", ref: "employee" },
      ...COMPANY_FIELDS,
      deliveryDate: { label: "納期" },
      deliveryPlace: { label: "納品場所" },
      deliveryDestinationId: { label: "納品先(登録済みの納品先)" },
      paymentTerms: { label: "支払条件" },
      // REQ-030 手順5
      transactionType: { label: "取引区分", options: { NORMAL: "通常", ADVANCE: "前受" } },
      isPrepaid: { label: "前受(入金済みで受注)", format: "boolean" },
      terms: { label: "取引条件", format: "multiline" },
      totalAmount: { label: "合計金額(税込)", format: "currency" },
      taxAmount: { label: "消費税額", format: "currency" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: {
      ...AUDIT_HIDDEN,
      ...APPROVAL_HIDDEN,
      ...SAVE_ONLY_HIDDEN,
      orderAcknowledgmentR2Path: "注文請書のファイルの場所(内部用)",
      shipmentStatus: "出荷の状況(後の処理で決まる)",
      prepaidAt: "前受の入金日時(入金の処理で決まる)",
    },
    items: {
      table: "salesOrderItems",
      columns: {
        ...SALES_ITEM_COLUMNS,
        accountCode: { label: "勘定科目", ref: "account" },
        deliveryDate: { label: "明細の納期", format: "date" },
        warehouseAllocationRequest: { label: "引当の指定" },
      },
      hidden: {
        ...ITEM_HIDDEN,
        salesOrderId: "受注番号(ヘッダーに出す)",
        sourceQuoteItemId: "元の見積明細とのつながり(内部番号)",
        backorderedQuantity: "欠品の数量(引当の処理で決まる)",
      },
    },
  },

  // 売上(sales/invoices)
  sales_invoices: {
    table: "salesInvoices",
    header: {
      id: { label: "売上番号" },
      title: { label: "件名" },
      documentType: {
        label: "伝票の種類",
        options: { SALES: "売上", RETURN: "返品", DISCOUNT: "値引", REVERSAL: "赤伝" },
      },
      originalInvoiceId: { label: "元の売上番号" },
      partnerId: { label: "得意先", ref: "partner" },
      salesOrderId: { label: "受注番号" },
      invoiceDate: { label: "売上日", format: "date" },
      projectId: { label: "プロジェクト", ref: "project" },
      salesPersonEmployeeNumber: { label: "自社担当者", ref: "employee" },
      inputPersonEmployeeNumber: { label: "入力者", ref: "employee" },
      ...COMPANY_FIELDS,
      paymentTerms: { label: "支払条件" },
      totalAmount: { label: "合計金額(税込)", format: "currency" },
      taxAmount: { label: "消費税額", format: "currency" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: {
      ...AUDIT_HIDDEN,
      ...APPROVAL_HIDDEN,
      ...SAVE_ONLY_HIDDEN,
      billingStatus: "請求の状況(請求の処理で決まる)",
    },
    items: {
      table: "salesInvoiceItems",
      columns: { ...SALES_ITEM_COLUMNS, accountCode: { label: "勘定科目", ref: "account" } },
      hidden: {
        ...ITEM_HIDDEN,
        salesInvoiceId: "売上番号(ヘッダーに出す)",
        sourceOrderItemId: "元の受注明細とのつながり(内部番号)",
      },
    },
  },

  // REQ-017: 請求(sales/billing)
  sales_billing: {
    table: "billingHeaders",
    header: {
      id: { label: "請求番号" },
      title: { label: "件名" },
      partnerId: { label: "請求先", ref: "partner" },
      billingDate: { label: "請求日", format: "date" },
      mode: { label: "請求の種類", options: { PER_TRANSACTION: "都度請求", PERIODIC: "締め請求" } },
      // REQ-030 手順6
      billingType: { label: "請求の種別", options: { NORMAL: "通常", ADVANCE: "前受請求" } },
      salesOrderId: { label: "前受請求の元の受注番号" },
      periodStart: { label: "対象期間(開始)", format: "date" },
      periodEnd: { label: "対象期間(終了)", format: "date" },
      totalAmount: { label: "合計金額(税込)", format: "currency" },
      taxAmount: { label: "消費税額", format: "currency" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: {
      ...AUDIT_HIDDEN,
      status: "伝票の状態(申請の状態として別に出す)",
      reconciledAmount: "入金の消込額(入金の記録で決まる。承認の時点では0円)",
      reconciliationStatus: "消込の状況(入金の記録で決まる)",
      invoicePdfR2Path: "請求書 PDF の保存場所(承認の後に発行する)",
    },
    items: {
      table: "billingItems",
      columns: {
        salesInvoiceId: { label: "売上番号" },
        itemName: { label: "品名(手入力の行)" },
        quantity: { label: "数量", format: "number" },
        unitPrice: { label: "単価", format: "currency" },
        taxCategoryCode: { label: "税区分", ref: "taxCategory" },
        amount: { label: "金額", format: "currency" },
        taxAmount: { label: "消費税額", format: "currency" },
      },
      hidden: { ...ITEM_HIDDEN, billingHeaderId: "請求番号(ヘッダーに出す)" },
    },
  },
};
