import type { QuoteListResponse } from "shared/sales/quotes";
import type { KnownFields } from "../../../_shared/api-record";

export interface QuoteAttachment {
  id?: string;
  fileName: string;
  storageType: "R2" | "GOOGLE_DRIVE" | "EXTERNAL_LINK";
  attachmentR2Path?: string | null;
  externalUrl?: string | null;
  fileType?: string;
  // 旧形式の添付データ(snake_case)の読み替え用。保存時の fileType 未指定の場合の代替として参照する
  file_type?: string;
}

export interface QuoteItem {
  // 保存済みの明細のID(新しく追加した明細には無い)。保存時に送り、明細IDを保ったまま更新する
  id?: string;
  itemId: string;
  itemName?: string;
  inputType: "MASTER" | "DIRECT";
  quantity: number;
  unitPrice: number;
  costPrice?: number | null;
  memo?: string | null;
  // Item4-b: 単位・税区分。商品選択時にitemsマスタから自動セットされるが、手動選択も可能
  unitCode?: string | null;
  taxCategoryCode?: string | null;
}

// 応答の形は packages/shared/src/sales/quotes.ts の一覧の定義(quoteRecordSchema)から作る。
// 画面だけが使う項目(明細・添付・旧形式の snake_case など)はこの型に手で足す。
type QuoteListRow = Extract<QuoteListResponse, unknown[]>[number];

export interface QuoteRecord extends Omit<KnownFields<QuoteListRow>, "status" | "attachments" | "hasPendingUpdateRequest"> {
  // REQ-015: LOST(失注)を足した
  status: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "PENDING_DELETION" | "LOST";
  // 添付は画面の添付欄で storageType を絞って使うため、フロント側の型を使う
  attachments?: QuoteAttachment[];
  items?: QuoteItem[];
  version?: number;
  // BUG-158: 承認待ちの変更申請があるか(一覧・詳細の応答)
  hasPendingUpdateRequest?: boolean;
  company_name?: string;
  company_zip?: string;
  companyZip?: string;
  company_address?: string;
  company_tel?: string;
  company_fax?: string;
  company_department?: string | null;
  // 旧形式のデータ(snake_case)の読み替え用
  delivery_date?: string;
  delivery_place?: string;
  payment_terms?: string;
}

// 見積一覧の絞り込み条件(useQuoteListActions の filters)
export type QuoteSearchFilters = {
  id: string;
  title: string;
  partnerId: string;
  itemName: string;
  startDate: string;
  endDate: string;
  // REQ-038: null は「未指定」(既定値=ログイン中の社員。管理者は空)。"" は「すべて」
  salesPerson: string | null;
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

// Item4-b: 単位・税区分のドロップダウン用ルックアップ(master/products/_types と同じ最小パターン)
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

// 【追加】部署マスタの型定義
export interface DepartmentMaster {
  id: string; // サロゲートID (UUIDや自動採番ID)
  code?: string; // 部署コード (例: DEPT-001)
  name: string; // 部署名 (例: 営業部)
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

// 見積フォームの保存時に親へ渡すペイロード(useQuoteForm.buildCurrentPayload の戻り値)
export interface QuoteFormPayload {
  quoteId: string;
  quoteTitle: string;
  customerId: string;
  quoteDate: string;
  validUntil: string;
  status: QuoteRecord["status"];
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
  paymentTerms: string;
  projectId: string;
  items: QuoteItem[];
  attachments: QuoteAttachment[];
  selectedFiles: { [key: string]: File };
  totalAmount: number;
  taxAmount: number;
}
