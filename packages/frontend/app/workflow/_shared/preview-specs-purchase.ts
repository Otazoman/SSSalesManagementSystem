// 購買の伝票の承認のプレビューの設定(購買申請・発注・仕入)。preview-specs.ts から組み立てる。
import { AUDIT_HIDDEN, APPROVAL_HIDDEN, SAVE_ONLY_HIDDEN, ITEM_HIDDEN, INPUT_TYPE_OPTIONS, COMPANY_FIELDS, SALES_ITEM_COLUMNS } from "./preview-specs-common";
import type { PreviewSpec } from "./preview-specs-types";

export const PURCHASE_PREVIEW_SPECS: Record<string, PreviewSpec> = {
  // 購買申請(purchase/requisitions)
  purchase_requisitions: {
    table: "purchaseRequests",
    header: {
      id: { label: "購買申請番号" },
      title: { label: "件名" },
      requestType: { label: "申請の種類" },
      applicantId: { label: "申請者", ref: "user" },
      departmentSurrogateId: { label: "申請部署", ref: "department" },
      partnerId: { label: "仕入先", ref: "partner" },
      partnerName: { label: "仕入先名" },
      partnerInputType: { label: "仕入先の入力の種類", options: INPUT_TYPE_OPTIONS },
      projectId: { label: "プロジェクト", ref: "project" },
      inputPersonEmployeeNumber: { label: "入力者", ref: "employee" },
      isDirectShipment: { label: "直送", format: "boolean" },
      directSalesOrderId: { label: "直送する受注番号" },
      totalAmount: { label: "合計金額", format: "currency" },
      taxAmount: { label: "消費税額", format: "currency" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: { ...AUDIT_HIDDEN, ...APPROVAL_HIDDEN, ...SAVE_ONLY_HIDDEN },
    items: {
      table: "purchaseRequestItems",
      columns: {
        itemId: { label: "品目", ref: "item" },
        itemName: { label: "品目名" },
        inputType: { label: "入力の種類", options: INPUT_TYPE_OPTIONS },
        quantity: { label: "数量", format: "number" },
        unitCode: { label: "単位", ref: "unit" },
        estimatedUnitPrice: { label: "見込み単価", format: "currency" },
        taxCategoryCode: { label: "税区分", ref: "taxCategory" },
        accountCode: { label: "勘定科目", ref: "account" },
        memo: { label: "明細備考" },
      },
      hidden: {
        ...ITEM_HIDDEN,
        requestId: "購買申請番号(ヘッダーに出す)",
        salesOrderItemId: "受注明細とのつながり(内部番号)",
      },
    },
  },

  // 発注(purchase/orders)
  purchase_orders: {
    table: "orders",
    header: {
      id: { label: "発注番号" },
      title: { label: "件名" },
      requestId: { label: "購買申請番号" },
      partnerId: { label: "仕入先", ref: "partner" },
      orderDate: { label: "発注日", format: "date" },
      orderType: { label: "発注の種類" },
      projectId: { label: "プロジェクト", ref: "project" },
      purchasePersonEmployeeNumber: { label: "自社担当者", ref: "employee" },
      inputPersonEmployeeNumber: { label: "入力者", ref: "employee" },
      ...COMPANY_FIELDS,
      deliveryDate: { label: "納期" },
      deliveryPlace: { label: "納品場所名" },
      // REQ-009
      deliveryPlaceAddress: { label: "納品場所の所在地" },
      deliveryLocationId: { label: "納品先の拠点", ref: "businessLocation" },
      deliveryWarehouseId: { label: "納品先の倉庫", ref: "warehouse" },
      isDirectShipment: { label: "直送", format: "boolean" },
      directSalesOrderId: { label: "直送する受注番号" },
      paymentTerms: { label: "支払条件" },
      // REQ-030 手順5
      transactionType: { label: "取引区分", options: { NORMAL: "通常", ADVANCE: "前払" } },
      totalAmount: { label: "合計金額(税込)", format: "currency" },
      taxAmount: { label: "消費税額", format: "currency" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: {
      ...AUDIT_HIDDEN,
      ...APPROVAL_HIDDEN,
      ...SAVE_ONLY_HIDDEN,
      paidAt: "支払の日時(支払の処理で決まる)",
      isPaid: "支払済み(支払の処理で決まる)",
      orderDocumentR2Path: "発注書のファイルの場所(内部用)",
    },
    items: {
      table: "orderItems",
      columns: {
        itemId: { label: "品目", ref: "item" },
        itemName: { label: "品目名" },
        inputType: { label: "入力の種類", options: INPUT_TYPE_OPTIONS },
        quantity: { label: "数量", format: "number" },
        unitCode: { label: "単位", ref: "unit" },
        unitPrice: { label: "単価(税抜)", format: "currency" },
        taxCategoryCode: { label: "税区分", ref: "taxCategory" },
        accountCode: { label: "勘定科目", ref: "account" },
        requestedDeliveryDate: { label: "希望納期", format: "date" },
        answeredDeliveryDate: { label: "回答納期", format: "date" },
        memo: { label: "明細備考" },
      },
      hidden: {
        ...ITEM_HIDDEN,
        orderId: "発注番号(ヘッダーに出す)",
        purchaseRequestItemId: "購買申請の明細とのつながり(内部番号)",
        salesOrderItemId: "受注明細とのつながり(内部番号)",
      },
    },
  },

  // 仕入(purchase/receipts)
  purchase_recognitions: {
    table: "purchaseRecognitions",
    header: {
      id: { label: "仕入番号" },
      title: { label: "件名" },
      documentType: {
        label: "伝票の種類",
        options: { PURCHASE: "仕入", RETURN: "返品", DISCOUNT: "値引", REVERSAL: "赤伝" },
      },
      originalRecognitionId: { label: "元の仕入番号" },
      partnerId: { label: "仕入先", ref: "partner" },
      orderId: { label: "発注番号" },
      recognitionDate: { label: "仕入日", format: "date" },
      projectId: { label: "プロジェクト", ref: "project" },
      purchasePersonEmployeeNumber: { label: "自社担当者", ref: "employee" },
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
      paymentStatus: "支払の状況(支払の処理で決まる)",
      receiptIds: "対象の入庫(内部番号)",
    },
    items: {
      table: "purchaseRecognitionItems",
      columns: { ...SALES_ITEM_COLUMNS, accountCode: { label: "勘定科目", ref: "account" } },
      hidden: {
        ...ITEM_HIDDEN,
        purchaseRecognitionId: "仕入番号(ヘッダーに出す)",
        sourceOrderItemId: "元の発注明細とのつながり(内部番号)",
      },
    },
  },
};
