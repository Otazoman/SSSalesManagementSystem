// 在庫・棚卸管理の承認のプレビューの設定(入庫・出庫・品質区分変更・廃棄・返品・入荷指示・出荷指示・棚卸・一時保管)。
// preview-specs.ts から組み立てる。
import { AUDIT_HIDDEN, APPROVAL_HIDDEN, ITEM_HIDDEN } from "./preview-specs-common";
import type { PreviewFieldSpec, PreviewSpec } from "./preview-specs-types";

export const INVENTORY_TEMPORARY_HOLDING_SPECS: Record<string, PreviewSpec> = {
  // REQ-011(2): 一時保管の受入・払出・調整(在庫・棚卸管理の「一時保管」タブ)。1件の動きごとの申請
  inventory_temporary_holdings: {
    table: "temporaryHoldingMovements",
    header: {
      holdingId: { label: "一時保管番号" },
      movementType: { label: "動きの種類", options: { RECEIVE: "受入", RELEASE: "払出", ADJUST: "数量の調整", MOVE_TO_STOCK: "在庫へ移行" } },
      quantity: { label: "数量の増減", format: "number" },
      movementDate: { label: "日付", format: "date" },
      memo: { label: "メモ・理由", format: "multiline" },
      category: { label: "区分", options: { OWN: "自社品", CUSTODY: "預り品" } },
      itemName: { label: "品名" },
      spec: { label: "規格・メモ" },
      unitName: { label: "単位" },
      warehouseId: { label: "倉庫", ref: "warehouse" },
      locationId: { label: "ロケーション", ref: "location" },
      partnerId: { label: "取引先", ref: "partner" },
      holdingSourceId: { label: "元の伝票(発注)" },
      sourceType: { label: "払出の相手の伝票の種類", options: { SALES_ORDER: "受注" } },
      sourceId: { label: "払出の相手の伝票(受注)" },
      sourceItemId: { label: "払出の相手の明細" },
      currentQuantity: { label: "今の数量(確定分)", format: "number" },
    },
    hidden: {
      ...AUDIT_HIDDEN,
      id: "動きの内部番号",
      approvalStatus: "承認の状態(申請の状態として別に出す)",
      holdingSourceType: "元の伝票の種類(元の伝票の番号として出す)",
    },
  },
};

// ---- 在庫(入庫・出庫・品質区分変更・廃棄・返品・入荷指示・出荷指示・棚卸) ----
const QUALITY_OPTIONS = { NORMAL: "良品", DAMAGED: "破損品", QUARANTINE: "検品待ち" };
const INSPECTION_OPTIONS = { PASSED: "良品", DAMAGED: "破損", QUARANTINE: "検品待ち" };
const STOCK_HIDDEN = { ...AUDIT_HIDDEN, ...APPROVAL_HIDDEN, qrCodeKey: "QR コードの読み取り用の番号(内部用)" };
// 1件の在庫の記録(品質区分変更・廃棄・返品・棚卸)の共通の項目
export const STOCK_ROW_FIELDS: Record<string, PreviewFieldSpec> = {
  id: { label: "番号" },
  itemId: { label: "品目", ref: "item" },
  warehouseId: { label: "倉庫", ref: "warehouse" },
  locationId: { label: "ロケーション", ref: "location" },
  lotNumber: { label: "ロット番号" },
  accountCode: { label: "勘定科目", ref: "account" },
};

export const INVENTORY_SPECS: Record<string, PreviewSpec> = {
  "inventory_stock:receipt": {
    table: "itemReceiptHeaders",
    header: {
      id: { label: "入庫番号" },
      receivedDate: { label: "入庫日", format: "date" },
      partnerId: { label: "仕入先", ref: "partner" },
      orderId: { label: "発注番号" },
      receiptInstructionId: { label: "入荷指示番号" },
      sourceWarehouseId: { label: "移動元倉庫", ref: "warehouse" },
      supplierInvoiceNumber: { label: "仕入先の納品書番号" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: { ...STOCK_HIDDEN, attachmentR2Path: "添付ファイルの場所(内部用)" },
    items: {
      table: "itemReceiptItems",
      columns: {
        itemId: { label: "品目", ref: "item" },
        warehouseId: { label: "倉庫", ref: "warehouse" },
        locationId: { label: "ロケーション", ref: "location" },
        lotNumber: { label: "ロット番号" },
        receivedQuantity: { label: "数量", format: "number" },
        inspectionStatus: { label: "検品", options: INSPECTION_OPTIONS },
        inspectionMemo: { label: "検品メモ" },
        accountCode: { label: "勘定科目", ref: "account" },
        memo: { label: "明細備考" },
      },
      hidden: {
        ...ITEM_HIDDEN,
        receiptHeaderId: "入庫番号(ヘッダーに出す)",
        orderItemId: "発注明細とのつながり(内部番号)",
        stockTransferItemId: "倉庫間移動の明細とのつながり(内部番号。REQ-006)",
        actualProductPhotoR2Path: "現物の写真の場所(内部用)",
        itemAttachmentR2Path: "明細の添付の場所(内部用)",
        qrCodeKey: "QR コードの読み取り用の番号(内部用)",
      },
    },
  },
  "inventory_stock:shipment": {
    table: "itemShipmentHeaders",
    header: {
      id: { label: "出庫番号" },
      shippedDate: { label: "出庫日", format: "date" },
      partnerId: { label: "得意先", ref: "partner" },
      salesOrderId: { label: "受注番号" },
      shipmentInstructionId: { label: "出荷指示番号" },
      destinationWarehouseId: { label: "移動先倉庫", ref: "warehouse" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: {
      ...STOCK_HIDDEN,
      deliveryNoteR2Path: "納品書のファイルの場所(内部用)",
      directReceiptHeaderId: "直送完了の対になる入庫(内部番号)",
    },
    items: {
      table: "itemShipmentItems",
      columns: {
        itemId: { label: "品目", ref: "item" },
        warehouseId: { label: "倉庫", ref: "warehouse" },
        locationId: { label: "ロケーション", ref: "location" },
        lotNumber: { label: "ロット番号" },
        qualityStatus: { label: "品質区分", options: QUALITY_OPTIONS },
        shippedQuantity: { label: "数量", format: "number" },
        accountCode: { label: "勘定科目", ref: "account" },
        memo: { label: "明細備考" },
      },
      hidden: {
        ...ITEM_HIDDEN,
        shipmentHeaderId: "出庫番号(ヘッダーに出す)",
        salesOrderItemId: "受注明細とのつながり(内部番号)",
        qrCodeKey: "QR コードの読み取り用の番号(内部用)",
      },
    },
  },
  "inventory_stock:reclassification": {
    table: "stockReclassifications",
    header: {
      ...STOCK_ROW_FIELDS,
      fromQualityStatus: { label: "変更前の品質区分", options: QUALITY_OPTIONS },
      toQualityStatus: { label: "変更後の品質区分", options: QUALITY_OPTIONS },
      quantity: { label: "数量", format: "number" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: STOCK_HIDDEN,
  },
  "inventory_stock:disposal": {
    table: "stockDisposals",
    header: {
      ...STOCK_ROW_FIELDS,
      qualityStatus: { label: "品質区分", options: QUALITY_OPTIONS },
      quantity: { label: "数量", format: "number" },
      memo: { label: "廃棄理由", format: "multiline" },
    },
    hidden: STOCK_HIDDEN,
  },
  "inventory_stock:return": {
    table: "stockReturns",
    header: {
      ...STOCK_ROW_FIELDS,
      qualityStatus: { label: "品質区分", options: QUALITY_OPTIONS },
      direction: { label: "返品の方向", options: { OUTBOUND: "仕入先へ返品", INBOUND: "得意先から返品" } },
      quantity: { label: "数量", format: "number" },
      returnReason: { label: "返品理由" },
      returnDate: { label: "返品日", format: "date" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: STOCK_HIDDEN,
  },
  "inventory_instructions:shipment": {
    table: "itemShipmentInstructions",
    header: {
      id: { label: "出荷指示番号" },
      instructedShipDate: { label: "出荷予定日", format: "date" },
      partnerId: { label: "得意先", ref: "partner" },
      warehouseId: { label: "出荷元の倉庫", ref: "warehouse" },
      salesOrderId: { label: "受注番号" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: { ...STOCK_HIDDEN, instructionDocumentR2Path: "指示書のファイルの場所(内部用)" },
    items: {
      table: "itemShipmentInstructionItems",
      columns: {
        itemId: { label: "品目", ref: "item" },
        lotNumber: { label: "ロット番号" },
        instructedQuantity: { label: "指示数量", format: "number" },
        accountCode: { label: "勘定科目", ref: "account" },
        memo: { label: "明細備考" },
      },
      hidden: {
        ...ITEM_HIDDEN,
        instructionHeaderId: "出荷指示番号(ヘッダーに出す)",
        salesOrderItemId: "受注明細とのつながり(内部番号)",
      },
    },
  },
  "inventory_instructions:receipt": {
    table: "itemReceiptInstructions",
    header: {
      id: { label: "入荷指示番号" },
      instructedReceiveDate: { label: "入荷予定日", format: "date" },
      partnerId: { label: "仕入先", ref: "partner" },
      warehouseId: { label: "入荷先の倉庫", ref: "warehouse" },
      orderId: { label: "発注番号" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: { ...STOCK_HIDDEN, instructionDocumentR2Path: "指示書のファイルの場所(内部用)" },
    items: {
      table: "itemReceiptInstructionItems",
      columns: {
        itemId: { label: "品目", ref: "item" },
        lotNumber: { label: "ロット番号" },
        instructedQuantity: { label: "指示数量", format: "number" },
        accountCode: { label: "勘定科目", ref: "account" },
        memo: { label: "明細備考" },
      },
      hidden: {
        ...ITEM_HIDDEN,
        instructionHeaderId: "入荷指示番号(ヘッダーに出す)",
        orderItemId: "発注明細とのつながり(内部番号)",
      },
    },
  },
  inventory_audit: {
    table: "stockAudits",
    header: {
      ...STOCK_ROW_FIELDS,
      qualityStatus: { label: "品質区分", options: QUALITY_OPTIONS },
      theoreticalQuantity: { label: "理論数量", format: "number" },
      countedQuantity: { label: "実棚数量", format: "number" },
      differenceQuantity: { label: "差異数量", format: "number" },
      memo: { label: "備考", format: "multiline" },
    },
    hidden: STOCK_HIDDEN,
  },
};
