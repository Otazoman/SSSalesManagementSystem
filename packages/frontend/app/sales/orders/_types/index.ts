import type { SalesOrderListResponse } from "shared/sales/orders";
import type { KnownFields } from "../../../_shared/api-record";
// K-2-b: 明細単位の勘定科目選択肢(master/products/_types/index.tsのAccountLookupと同型)
import type { TransactionType } from "../../../_shared/transaction-type";
import type { AdvanceDocumentSummary } from "../../../_shared/ui/AdvanceTransactionField";

export interface AccountLookup {
  code: string;
  name: string;
}

export interface ProjectLookup {
  id: string;
  name: string;
}

// 新規要望(2026-09-23): 取引先ごとの複数納品先(受注の納品先選択で使う)
export interface PartnerDeliveryDestinationLookup {
  id: string;
  partnerId: string;
  name: string;
  postalCode?: string | null;
  address?: string | null;
}

export interface OrderAttachment {
  id?: string;
  fileName: string;
  storageType: "R2" | "GOOGLE_DRIVE" | "EXTERNAL_LINK";
  attachmentR2Path?: string | null;
  externalUrl?: string | null;
  fileType?: string;
  // 旧形式の添付データ(snake_case)の読み替え用。保存時の fileType 未指定の場合の代替として参照する
  file_type?: string;
}

export interface OrderItem {
  // 明細ID(保存済みの明細のみ)。保存時に送ると、サーバー側で明細IDを保ったまま更新する(2026-10-18)
  id?: string;
  itemId: string;
  itemName?: string;
  inputType: "MASTER" | "DIRECT";
  quantity: number;
  unitPrice: number;
  costPrice?: number | null;
  memo?: string | null;
  unitCode?: string | null;
  taxCategoryCode?: string | null;
  // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
  accountCode?: string | null;
  // Item7: どの見積明細に由来するか(見積からの受注作成時のみ設定、表示用トレーサビリティのみ)
  sourceQuoteItemId?: string | null;
  // Item7残課題2-5: 倉庫×数量の内訳リクエスト(JSON文字列)。未指定なら引当実行時に自動でFIFO割当する
  warehouseAllocationRequest?: string | null;
  // Item7残課題2-5: 引当できなかった残数量(バックオーダー、サーバー側で計算・保存される読み取り専用値)
  backorderedQuantity?: number;
  // 新規要望(2026-10-18): 明細行ごとの納期(YYYY-MM-DD)。紐づく発注の回答納期から反映されることもある
  deliveryDate?: string | null;
}

export interface WarehouseAllocationLine {
  warehouseId: string;
  quantity: number;
}

export interface WarehouseAvailability {
  warehouseId: string;
  warehouseName: string;
  available: number;
}

// Item7残課題6: 受注→出荷指示/出庫の消込連携。受注明細ごとの出荷済/残数量・倉庫別引当内訳
export interface ShipmentProgressWarehouseBreakdown {
  warehouseId: string;
  warehouseName: string;
  warehouseType: "INTERNAL" | "EXTERNAL";
  reservedQuantity: number;
}

export interface ShipmentProgressItem {
  salesOrderItemId: string;
  itemId: string | null;
  itemName: string | null;
  inputType: string | null;
  quantity: number;
  shippedQuantity: number;
  remainingQuantity: number;
  reservations: ShipmentProgressWarehouseBreakdown[];
  // BUG-109: 直送の発注とつながる明細(発注の「直送完了」で出荷する。出荷指示・出庫の対象外)
  isDirectShipment?: boolean;
}

// 受注一覧からの一括出荷指示/出庫作成プレビュー・実行結果の型
// (POST /api/sales-orders/bulk-shipment-plan, /api/sales-orders/bulk-shipment-execute)
export interface BulkPlanManualItem {
  salesOrderItemId: string;
  itemId: string | null;
  itemName: string | null;
  remainingQuantity: number;
  reason: "NO_LOCATION_CANDIDATE" | "AMBIGUOUS_LOCATION" | "INSUFFICIENT_STOCK";
  candidateCount: number;
}

export interface BulkPlanOrderInstruction {
  warehouseId: string;
  warehouseName: string;
  items: { salesOrderItemId: string; itemId: string; itemName: string | null; quantity: number }[];
}

export interface BulkPlanOrderShipment {
  items: {
    salesOrderItemId: string;
    itemId: string;
    itemName: string | null;
    locationId: string;
    lotNumber: string;
    qualityStatus: string;
    quantity: number;
  }[];
}

export interface BulkPlanOrderResult {
  orderId: string;
  partnerId: string;
  instruction: BulkPlanOrderInstruction | null;
  shipment: BulkPlanOrderShipment | null;
  manualItems: BulkPlanManualItem[];
  skipped: boolean;
  error: string | null;
}

// 応答の形は packages/shared/src/sales/orders.ts の一覧の定義(salesOrderRecordSchema)から作る。
// 画面だけが使う項目(明細・添付・前受請求・郵便番号など)はこの型に手で足す。
type SalesOrderListRow = Extract<SalesOrderListResponse, unknown[]>[number];

export interface OrderRecord extends Omit<KnownFields<SalesOrderListRow>, "status" | "attachments" | "hasPendingUpdateRequest"> {
  // BUG-158: 承認待ちの変更申請があるか(一覧・詳細の応答)
  hasPendingUpdateRequest?: boolean;
  // 受注の状態(承認フローの途中の値に絞る)
  status: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "PENDING_DELETION";
  // 添付は画面の添付欄で storageType を絞って使うため、フロント側の型を使う
  attachments?: OrderAttachment[];
  items?: OrderItem[];
  companyZip?: string;
  // REQ-030: この受注に紐づく前受請求(詳細取得時のみ設定)
  advanceBilling?: AdvanceDocumentSummary | null;
  // REQ-030 手順5: 取引区分(通常/前受)。前受の印は前受の受注にだけ付けられる
  transactionType: "NORMAL" | "ADVANCE";
}

export interface PartnerMaster {
  id: string;
  name: string;
  type?: string;
  email?: string | null;
  closingDay?: number | null;
  closing_day?: number | null;
  paymentMonthOffset?: number | null;
  payment_month_offset?: number | null;
  paymentDay?: number | null;
  payment_day?: number | null;
  paymentMethod?: string | null;
  payment_method?: string | null;
  address?: string | null;
}

export interface ProductMaster {
  id: string;
  name: string;
  price: number;
  baseUnitCode?: string;
  taxCategoryCode?: string;
}

export interface UnitLookup {
  code: string;
  name: string;
}

export interface TaxCategoryLookup {
  code: string;
  name: string;
  taxType: "EXEMPT" | "STANDARD" | "VARIABLE";
  taxRate: number;
}

export interface DepartmentMaster {
  id: string;
  code?: string;
  name: string;
}

export interface UserOption {
  id: string;
  name: string;
  employeeNumber: string;
  department?: string;
  departments?: string[];
  departmentId?: string;
  department_id?: string;
  relations?: { departmentId?: string; department_id?: string }[];
}

// Item7: 見積からの受注作成(QuotePickerModal)で使う、見積側の最小限の型
export interface SourceQuoteSummary {
  id: string;
  title: string | null;
  partnerId: string;
  status: string;
  totalAmount: number;
  // BUG-162: 一覧に出す見積日(一覧は見積日の新しい順)
  quoteDate?: string | null;
  // Item7残課題: 見積詳細取得後に営業担当引き継ぎ用としてセットする(一覧取得時点では未設定)
  salesPersonEmployeeNumber?: string | null;
  // 追加要望: 見積詳細取得後にプロジェクト引き継ぎ用としてセットする(一覧取得時点では未設定)
  projectId?: string | null;
}

export interface SourceQuoteItem {
  id: string;
  itemId: string | null;
  itemName: string | null;
  inputType?: string | null;
  quantity: number;
  unitPrice: number;
  costPrice?: number | null;
  memo?: string | null;
  unitCode?: string | null;
  taxCategoryCode?: string | null;
}

// Item7: 見積から受注フォームへ引き継ぐ初期値(この時点ではまだDBに書き込まない)
export interface OrderPrefillData {
  title: string | null;
  partnerId: string;
  sourceQuoteId: string;
  orderDate: string;
  items: OrderItem[];
  // Item7残課題: 営業担当は見積から引き継ぐ(入力担当者は引き継がず、ログインユーザーを既定値とする)
  salesPersonEmployeeNumber?: string | null;
  // 追加要望: プロジェクト。見積からそのまま引き継ぐ
  projectId?: string | null;
}

// 受注フォームの保存時に親へ渡すペイロード(useOrderForm.buildCurrentPayload の戻り値)
export interface OrderFormPayload {
  orderId: string;
  orderTitle: string;
  partnerId: string;
  sourceQuoteId: string | null;
  orderDate: string;
  status: OrderRecord["status"];
  companyDepartment: string;
  salesPersonEmployeeNumber: string;
  inputPersonEmployeeNumber: string;
  memo: string;
  terms: string;
  companyName: string;
  companyZip: string;
  companyAddress: string;
  companyTel: string;
  companyFax: string;
  deliveryDate: string;
  deliveryPlace: string;
  deliveryDestinationId: string | null;
  paymentTerms: string;
  projectId: string;
  isPrepaid: boolean;
  prepaidAt: string;
  transactionType: TransactionType;
  items: OrderItem[];
  attachments: OrderAttachment[];
  selectedFiles: { [key: string]: File };
  totalAmount: number;
  taxAmount: number;
}

// 受注一覧の絞り込み条件(useOrderListActions の filters)
export type OrderSearchFilters = {
  id: string;
  title: string;
  partnerId: string;
  itemName: string;
  startDate: string;
  endDate: string;
  // REQ-038: null は「未指定」(既定値=ログイン中の社員。管理者は空)。"" は「すべて」
  salesPerson: string | null;
  hasBackorder: string;
  hasUnrecognizedSales: string;
  advanceStatus: string;
};
