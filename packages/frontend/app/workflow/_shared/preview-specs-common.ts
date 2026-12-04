// preview-specs.ts の共通の設定(表示しない項目・伝票の共通の項目・選択肢)。各 preview-specs-*.ts から使う。
import type { PreviewFieldSpec } from "./preview-specs-types";

// ---- 共通の「表示しない項目」 ----
export const AUDIT_HIDDEN: Record<string, string> = {
  createdAt: "記録の日時(監査用)",
  createdBy: "記録した人(監査用)",
  updatedAt: "記録の日時(監査用)",
  updatedBy: "記録した人(監査用)",
};
export const APPROVAL_HIDDEN: Record<string, string> = {
  status: "伝票の状態(申請の状態として別に出す)",
  currentApprovalLayer: "承認の段(承認の進み具合として別に出す)",
  approvalFlowId: "承認フロー(承認の進み具合として別に出す)",
};
// 申請の時に退避した保存データにだけある項目(画面の保存処理の都合で送っている別名など)
export const SAVE_ONLY_HIDDEN: Record<string, string> = {
  customerId: "取引先の別名(取引先として出す)",
  customerName: "取引先名の別名(取引先として出す)",
  company_department: "担当者所属部署の別名(担当者所属部署として出す)",
  isRevisionUp: "改定するかの指示(保存の時だけ使う)",
  attachments: "添付ファイル(添付として別に出す)",
  items: "明細(明細として別に出す)",
};
export const ITEM_HIDDEN: Record<string, string> = {
  id: "明細の内部番号",
  sortOrder: "明細の並び順(表の並びで出す)",
};

export const INPUT_TYPE_OPTIONS = { MASTER: "品目マスタ", DIRECT: "直接入力" };

// ---- 伝票の共通の項目 ----
export const COMPANY_FIELDS: Record<string, PreviewFieldSpec> = {
  companyName: { label: "自社 会社名" },
  companyDepartment: { label: "担当者所属部署", ref: "department" },
  companyAddress: { label: "自社 住所" },
  companyTel: { label: "自社 TEL" },
  companyFax: { label: "自社 FAX" },
};

export const SALES_ITEM_COLUMNS: Record<string, PreviewFieldSpec> = {
  itemId: { label: "品目", ref: "item" },
  itemName: { label: "品目名" },
  inputType: { label: "入力の種類", options: INPUT_TYPE_OPTIONS },
  quantity: { label: "数量", format: "number" },
  unitCode: { label: "単位", ref: "unit" },
  unitPrice: { label: "単価(税抜)", format: "currency" },
  costPrice: { label: "原価", format: "currency" },
  amount: { label: "金額", format: "currency" },
  taxCategoryCode: { label: "税区分", ref: "taxCategory" },
  memo: { label: "明細備考" },
};
