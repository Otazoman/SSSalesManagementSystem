import * as v from "valibot";
import { salesInvoiceLineRecordSchema, salesInvoiceRecordSchema } from "shared/sales/invoices";

// K-2-b: 明細単位の勘定科目選択肢(master/products/_types/index.tsのAccountLookupと同型)
export interface AccountLookup {
  code: string;
  name: string;
}

export interface ProjectLookup {
  id: string;
  name: string;
}

export interface SalesInvoiceAttachment {
  id?: string;
  fileName: string;
  storageType: "R2" | "GOOGLE_DRIVE" | "EXTERNAL_LINK";
  attachmentR2Path?: string | null;
  externalUrl?: string | null;
  fileType?: string;
  // 旧形式の添付データ(snake_case)の読み替え用。保存時の fileType 未指定の場合の代替として参照する
  file_type?: string;
}

// 明細行の型(フォームの入力と共用)。応答の定義(salesInvoiceLineRecordSchema)から、画面が読む・書く項目を取る。
// 入力行には id・金額・順序が無いので Partial にして省けるようにする。品目は入力で必ず選ぶため itemId は string(応答では null もありうる)。
type SharedSalesInvoiceLine = v.InferInput<typeof salesInvoiceLineRecordSchema>;
export type SalesInvoiceItem = Partial<
  Pick<
    SharedSalesInvoiceLine,
    | "id"
    | "salesInvoiceId"
    | "amount"
    | "sortOrder"
    | "costPrice"
    | "memo"
    | "unitCode"
    | "taxCategoryCode"
    // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
    | "accountCode"
    // Item8: 受注明細単位で売上を起こす場合の参照(単独売上/受注ヘッダー単位の場合はnull)
    | "sourceOrderItemId"
  >
> &
  Pick<SharedSalesInvoiceLine, "quantity" | "unitPrice"> & {
    itemId: string;
    itemName?: string;
    inputType: "MASTER" | "DIRECT";
  };

export type SalesInvoiceDocumentType = "SALE" | "RETURN" | "DISCOUNT" | "CORRECTION";

// 応答の形は packages/shared/src/sales/invoices.ts の一覧の定義(salesInvoiceRecordSchema)から作る。
// 画面だけが使う項目(明細・添付・旧形式の snake_case など)はこの型に手で足す。
export interface SalesInvoiceRecord extends Omit<v.InferInput<typeof salesInvoiceRecordSchema>, "status" | "documentType" | "attachments" | "hasPendingUpdateRequest"> {
  // BUG-158: 承認待ちの変更申請があるか(一覧・詳細の応答)
  hasPendingUpdateRequest?: boolean;
  status: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "PENDING_DELETION";
  documentType: SalesInvoiceDocumentType;
  // 添付は画面の添付欄で storageType を絞って使うため、フロント側の型を使う
  attachments?: SalesInvoiceAttachment[];
  items?: SalesInvoiceItem[];
  // 旧形式のデータ(snake_case)の読み替え用。画面の初期値に使う
  company_name?: string;
  company_address?: string;
  company_tel?: string;
  company_fax?: string;
  company_department?: string | null;
  payment_terms?: string;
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

// Item8: 「受注から選択」ピッカーが一覧表示する、受注明細ごとの売上残数量情報
export interface SalesOrderItemProgress {
  salesOrderItemId: string;
  itemId: string | null;
  itemName: string | null;
  inputType: string | null;
  quantity: number;
  unitPrice: number;
  unitCode: string | null;
  taxCategoryCode: string | null;
  accountCode: string | null;
  basisQuantity: number;
  invoicedQuantity: number;
  remainingQuantity: number;
  basis: "SHIPPED" | "ORDERED";
}

export interface SalesOrderSummary {
  id: string;
  title: string | null;
  partnerId: string;
  status: string;
  totalAmount: number;
  // BUG-162: 一覧に出す受注日(一覧は受注日の新しい順)
  orderDate?: string | null;
  // 追加要望: プロジェクト。売上計上へそのまま引き継ぐ
  projectId?: string | null;
}

// 売上フォームの保存時に親へ渡すペイロード(useSalesInvoiceForm.buildCurrentPayload の戻り値)
export interface SalesInvoiceFormPayload {
  invoiceId: string;
  invoiceTitle: string;
  partnerId: string;
  salesOrderId: string;
  invoiceDate: string;
  status: SalesInvoiceRecord["status"];
  documentType: SalesInvoiceDocumentType;
  originalInvoiceId: string;
  companyDepartment: string;
  salesPersonEmployeeNumber: string;
  inputPersonEmployeeNumber: string;
  memo: string;
  companyName: string;
  companyAddress: string;
  companyTel: string;
  companyFax: string;
  paymentTerms: string;
  projectId: string;
  items: SalesInvoiceItem[];
  attachments: SalesInvoiceAttachment[];
  selectedFiles: { [key: string]: File };
  totalAmount: number;
  taxAmount: number;
}

// 売上一覧の絞り込み条件(useSalesInvoiceListActions の filters)
export type SalesInvoiceSearchFilters = {
  id: string;
  title: string;
  partnerId: string;
  itemName: string;
  documentType: string;
  startDate: string;
  endDate: string;
  // REQ-038: null は「未指定」(既定値=ログイン中の社員。管理者は空)。"" は「すべて」
  salesPerson: string | null;
};
