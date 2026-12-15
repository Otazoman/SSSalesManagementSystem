import * as v from "valibot";
import {
  purchaseRecognitionItemRecordSchema,
  purchaseRecognitionRecordSchema,
} from "shared/purchase/recognitions";

// K-2-b: 明細単位の勘定科目選択肢(master/products/_types/index.tsのAccountLookupと同型)
export interface AccountLookup {
  code: string;
  name: string;
}

export interface PurchaseRecognitionAttachment {
  id?: string;
  fileName: string;
  storageType: "R2" | "GOOGLE_DRIVE" | "EXTERNAL_LINK";
  attachmentR2Path?: string | null;
  externalUrl?: string | null;
  fileType?: string;
  // 旧形式の添付データ(snake_case)の読み替え用。保存時の fileType 未指定の場合の代替として参照する
  file_type?: string;
}

// 明細行の型(フォームの入力と共用)。応答の定義(purchaseRecognitionItemRecordSchema)から、画面が読む・書く項目を取る。
// 入力行には id・金額・順序が無いので Partial にして省けるようにする。品目は入力で必ず選ぶため itemId は string(応答では null もありうる)。
type SharedPurchaseRecognitionItem = v.InferInput<typeof purchaseRecognitionItemRecordSchema>;
export type PurchaseRecognitionItem = Partial<
  Pick<
    SharedPurchaseRecognitionItem,
    "id" | "purchaseRecognitionId" | "amount" | "sortOrder" | "sourceOrderItemId" | "memo" | "unitCode" | "taxCategoryCode" | "accountCode"
  >
> &
  Pick<SharedPurchaseRecognitionItem, "quantity" | "unitPrice"> & {
    itemId: string;
    itemName?: string;
    inputType: "MASTER" | "DIRECT";
  };

export type PurchaseRecognitionDocumentType = "PURCHASE" | "RETURN" | "DISCOUNT" | "CORRECTION";

// 仕入1件(伝票ヘッダー)の型は packages/shared/src/purchase/recognitions.ts の応答の定義(purchaseRecognitionRecordSchema)から作る。
// 画面が絞って使う項目(状態・伝票種別・添付)だけ手で上書きする。
export type PurchaseRecognitionRecord = Omit<
  v.InferInput<typeof purchaseRecognitionRecordSchema>,
  "status" | "documentType" | "attachments" | "hasPendingUpdateRequest"
> & {
  status: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "PENDING_DELETION";
  documentType: PurchaseRecognitionDocumentType;
  // BUG-158: 承認待ちの変更申請があるか(一覧・詳細の応答)
  hasPendingUpdateRequest?: boolean;
  attachments?: PurchaseRecognitionAttachment[];
  // 明細は詳細取得の応答にのみ付く(フォームの入力と共用の型)
  items?: PurchaseRecognitionItem[];
  // L-1-b: 対象検収(入庫)のid一覧。詳細取得(GET /:id)でのみ返る
  receiptIds?: string[];
  // 旧形式のデータ(snake_case)の読み替え用。画面の初期値に使う
  company_name?: string;
  company_address?: string;
  company_tel?: string;
  company_fax?: string;
  company_department?: string | null;
};

export interface ProjectLookup {
  id: string;
  name: string;
}

export interface PartnerMaster {
  id: string;
  name: string;
  type?: string;
  email?: string | null;
  address?: string | null;
}

export interface ProductMaster {
  id: string;
  name: string;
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

// Item10: 「発注から選択」ピッカーが一覧表示する、発注明細ごとの仕入残数量情報
export interface OrderItemProgress {
  sourceOrderItemId: string;
  itemId: string | null;
  itemName: string | null;
  inputType: string | null;
  quantity: number;
  unitPrice: number;
  unitCode: string | null;
  taxCategoryCode: string | null;
  accountCode: string | null;
  basisQuantity: number;
  recognizedQuantity: number;
  remainingQuantity: number;
  basis: "RECEIVED" | "ORDERED";
}

export interface OrderSummary {
  id: string;
  title: string | null;
  partnerId: string;
  status: string;
  totalAmount: number;
  // BUG-162: 一覧に出す発注日(一覧は発注日の新しい順)
  orderDate?: string | null;
  // 追加要望: プロジェクト。仕入計上へそのまま引き継ぐ
  projectId?: string | null;
}

// 仕入フォームの保存時に親へ渡すペイロード(usePurchaseRecognitionForm.buildCurrentPayload の戻り値)
export interface PurchaseRecognitionFormPayload {
  recognitionId: string;
  recognitionTitle: string;
  partnerId: string;
  orderId: string;
  recognitionDate: string;
  status: PurchaseRecognitionRecord["status"];
  documentType: PurchaseRecognitionDocumentType;
  originalRecognitionId: string;
  companyDepartment: string;
  purchasePersonEmployeeNumber: string;
  inputPersonEmployeeNumber: string;
  memo: string;
  companyName: string;
  companyAddress: string;
  companyTel: string;
  companyFax: string;
  paymentTerms: string;
  projectId: string;
  receiptIds: string[];
  items: PurchaseRecognitionItem[];
  attachments: PurchaseRecognitionAttachment[];
  selectedFiles: { [key: string]: File };
  totalAmount: number;
  taxAmount: number;
}

// 仕入一覧の絞り込み条件(usePurchaseRecognitionListActions の filters)
export type PurchaseRecognitionSearchFilters = {
  id: string;
  title: string;
  partnerId: string;
  itemName: string;
  documentType: string;
  startDate: string;
  endDate: string;
  // REQ-038: null は「未指定」(既定値=ログイン中の社員。管理者は空)。"" は「すべて」
  purchasePerson: string | null;
};
