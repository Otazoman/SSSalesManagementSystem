export interface LocationRecord {
  id: string;
  warehouseId: string;
  name: string;
  status: string;
}

export interface WarehouseRecord {
  id: string;
  name: string;
  warehouseType: string;
  status: string;
}

// Item6 Phase6-4: 出荷指示・自社出庫の得意先/入荷指示の仕入先選択に使う(取引先マスタの部分集合)
export interface PartnerRecord {
  id: string;
  name: string;
  type: string;
}

export interface ProductRecord {
  id: string;
  name: string;
  productBarcode: string | null;
  accountCode: string | null;
  baseUnitCode: string;
  status: string;
}

export interface StockRecord {
  id: string;
  itemId: string;
  itemName: string | null;
  warehouseId: string;
  warehouseName: string | null;
  locationId: string;
  locationName: string | null;
  lotNumber: string;
  accountCode: string;
  qualityStatus: string;
  quantity: number;
  updatedAt: string;
}

export interface ReceiptLineDraft {
  key: string;
  itemId: string;
  itemName: string;
  warehouseId: string;
  warehouseName: string;
  locationId: string;
  locationName: string;
  lotNumber: string;
  quantity: number;
  // Item6 Phase6-3-2: 入庫時検品(破損・不良品管理)。PASSED=良品/DAMAGED=破損/QUARANTINE=検品待ち
  inspectionStatus: string;
  inspectionMemo: string;
  // Item9: 「発注から選ぶ」で紐付けた発注明細(任意)
  orderItemId?: string | null;
}

export interface ShipmentLineDraft {
  key: string;
  locationId: string;
  locationName: string;
  itemId: string;
  itemName: string;
  quantity: number;
  lotNumber?: string;
  qualityStatus?: string;
  // Item7残課題6: この明細がどの受注明細の消込対象かを示す(任意、受注に紐づかない出庫ではnull)
  salesOrderItemId?: string | null;
}

// 品質区分変更・廃棄・返品の1件の型は packages/shared/src/inventory/{reclassifications,disposals,returns}.ts(backend の応答の定義から作る)
export type { StockReclassificationRecord as ReclassificationRecord } from "shared/inventory/reclassifications";
export type { StockDisposalRecord as DisposalRecord } from "shared/inventory/disposals";
import type { StockReturnRecord } from "shared/inventory/returns";
export type { StockReturnRecord };

/** 返品の1件(方向は画面の値の集合に絞る) */
export interface ReturnRecord extends Omit<StockReturnRecord, "direction"> {
  direction: "OUTBOUND" | "INBOUND";
}

// 入庫ヘッダー・明細の型は packages/shared/src/inventory/receipts.ts(Backend の応答の定義から作る)を使う
export type { ReceiptHeaderRecord, ReceiptItemRecord } from "shared/inventory/receipts";

// 出庫ヘッダー・明細の型は packages/shared/src/inventory/shipments.ts(Backend の応答の定義から作る)を使う
export type { ShipmentHeaderRecord, ShipmentItemRecord } from "shared/inventory/shipments";

// Item6 Phase6-3-2: 品質区分変更(破損・不良品管理)。targetTypeは入出庫と同じ"inventory_stock"を
// 共有するため、修正して再提出も/inventory/stockのeditId解決フローで扱う

// Item6 Phase6-3-3: 廃棄決定。targetTypeは入出庫と同じ"inventory_stock"を共有するため、
// 修正して再提出も/inventory/stockのeditId解決フローで扱う

// Item6 Phase6-4: 出荷指示(外部倉庫向け)の型は packages/shared/src/inventory/shipment-instructions.ts(Backend の応答の定義から作る)を使う。
// targetTypeは入出庫と同じ"inventory_stock"を共有するため、修正して再提出も/inventory/stockのeditId解決フローで扱う
export type { ShipmentInstructionHeaderRecord, ShipmentInstructionItemRecord } from "shared/inventory/shipment-instructions";

// Item6 Phase6-4: 入荷指示(外部倉庫向け)の型は packages/shared/src/inventory/receipt-instructions.ts(Backend の応答の定義から作る)を使う
export type { ReceiptInstructionHeaderRecord, ReceiptInstructionItemRecord } from "shared/inventory/receipt-instructions";

// Item6 Phase6-3-3: 返品(仕入先へ返品/得意先から返品の両方向)。targetTypeは入出庫と同じ
// "inventory_stock"を共有するため、修正して再提出も/inventory/stockのeditId解決フローで扱う
