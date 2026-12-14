import {
  QuoteRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  TaxCategoryLookup,
  QuoteFormPayload,
  DepartmentMaster,
} from "../_types";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { useQuoteFormHeader } from "./useQuoteFormHeader";
import { useQuoteFormItems } from "./useQuoteFormItems";
import { useQuoteFormAttachments } from "./useQuoteFormAttachments";
import { useQuoteFormMail } from "./useQuoteFormMail";
import { useQuoteFormPartner } from "./useQuoteFormPartner";
import { useQuoteFormCompany } from "./useQuoteFormCompany";
import { useQuoteFormInitialData } from "./useQuoteFormInitialData";
import { useQuoteFormAmounts } from "./useQuoteFormAmounts";

export type { PartnerContactOption } from "./useQuoteFormMail";

interface UseQuoteFormProps {
  editingId: string | null;
  quoteId: string;
  partners: PartnerMaster[];
  products: ProductMaster[];
  userMaster: UserOption[];
  departments: DepartmentMaster[];
  taxCategories?: TaxCategoryLookup[];
  onSubmit: (formData: QuoteFormPayload, isRevisionUp: boolean) => void;
  fetchSpecialPrice: (
    custID: string,
    prodID: string,
    quantity: number,
  ) => Promise<number | null>;
  initialData?: QuoteRecord | null;
  handleSingleMailSend?: (params: {
    quoteId: string;
    recipientEmail: string;
  }) => Promise<boolean>;
  // Item7残課題(見積へも展開): 入力担当者欄の新規作成時の既定値(ログインユーザー)
  currentUserEmployeeNumber?: string;
}

/**
 * `QuoteForm.tsx` の状態管理・副作用・イベントハンドラを束ねる専用hook(組み合わせ役)。
 * 役割ごとの hook(`useQuoteForm*.ts`)に分けてあり、この hook は同じ値を返すだけです。
 * 呼び出し順は元の effect の実行順に合わせてあります(変えないこと)。
 * マークアップは `QuoteForm.tsx` 及び `_components` 側に残しています。
 */
export function useQuoteForm({
  editingId,
  quoteId,
  partners,
  products,
  userMaster,
  departments,
  taxCategories = [],
  onSubmit,
  fetchSpecialPrice,
  initialData,
  handleSingleMailSend,
  currentUserEmployeeNumber,
}: UseQuoteFormProps) {
  const confirm = useConfirm();
  const header = useQuoteFormHeader({ departments, userMaster });
  const items = useQuoteFormItems({
    customerId: header.customerId,
    products,
    fetchSpecialPrice,
  });
  const attachments = useQuoteFormAttachments();
  // 得意先の連絡先の取得(effect)を含むため、company より前に呼ぶ
  const mail = useQuoteFormMail({
    customerId: header.customerId,
    partners,
    quoteId,
    handleSingleMailSend,
    confirm,
  });
  const partner = useQuoteFormPartner({
    partners,
    products,
    fetchSpecialPrice,
    header,
    items,
  });
  // 会社設定の取得(effect)を含む
  const company = useQuoteFormCompany({ editingId });
  // 初期データの反映(effect)。上の effect の後に呼ぶ
  useQuoteFormInitialData({
    editingId,
    initialData,
    partners,
    products,
    userMaster,
    currentUserEmployeeNumber,
    header,
    items,
    attachments,
    company,
    partner,
  });
  const amounts = useQuoteFormAmounts({
    items: items.items,
    taxCategories,
  });

  // Item4-e: 現在のフォーム入力値からpayloadを組み立てる。通常保存(handleFormSubmit)・
  // 承認済み見積の変更申請(QuoteForm側でonSubmitApprovedEditへ渡す)の双方から使う
  const buildCurrentPayload = () => ({
    quoteId,
    quoteTitle: header.quoteTitle,
    customerId: header.customerId,
    quoteDate: header.quoteDate,
    validUntil: header.validUntil,
    status: header.status,
    companyDepartment: header.salesPersonDepartment, // 自動参照した所属部署をペイロードに追加
    salesPersonEmployeeNumber: header.salesPersonEmployeeNumber,
    inputPersonEmployeeNumber: header.inputPersonEmployeeNumber,
    memo: header.memo,
    terms: header.terms,
    companyName: company.companyName,
    companyZip: company.companyZip,
    companyAddress: company.companyAddress,
    companyTel: company.companyTel,
    companyFax: company.companyFax,
    deliveryDate: header.deliveryDate,
    deliveryPlace: header.deliveryPlace,
    paymentTerms: header.paymentTerms,
    projectId: header.projectId,
    items: items.items,
    attachments: attachments.attachments,
    selectedFiles: attachments.selectedFiles,
    totalAmount: amounts.calcTotal(),
    taxAmount: amounts.calcTax(),
  });

  const handleFormSubmit = (e: React.FormEvent, isRevisionUp: boolean) => {
    e.preventDefault();
    onSubmit(buildCurrentPayload(), isRevisionUp);
  };

  return {
    quoteTitle: header.quoteTitle,
    setQuoteTitle: header.setQuoteTitle,
    customerId: header.customerId,
    quoteDate: header.quoteDate,
    setQuoteDate: header.setQuoteDate,
    validUntil: header.validUntil,
    setValidUntil: header.setValidUntil,
    status: header.status,
    setStatus: header.setStatus,
    // BUG-158: 改定が保存されると editingId が新しい版に変わるため、読み込んだ見積と同じ時だけ変更申請中とする
    hasPendingUpdateRequest: header.hasPendingUpdateRequest && initialData?.id === editingId,
    salesPersonEmployeeNumber: header.salesPersonEmployeeNumber,
    salesPersonDepartment: header.salesPersonDepartment,
    setSalesPersonDepartment: header.setSalesPersonDepartment,
    inputPersonEmployeeNumber: header.inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber: header.setInputPersonEmployeeNumber,
    memo: header.memo,
    setMemo: header.setMemo,
    terms: header.terms,
    setTerms: header.setTerms,
    projectId: header.projectId,
    setProjectId: header.setProjectId,
    companyName: company.companyName,
    setCompanyName: company.setCompanyName,
    companyZip: company.companyZip,
    setCompanyZip: company.setCompanyZip,
    companyAddress: company.companyAddress,
    setCompanyAddress: company.setCompanyAddress,
    companyTel: company.companyTel,
    setCompanyTel: company.setCompanyTel,
    companyFax: company.companyFax,
    setCompanyFax: company.setCompanyFax,
    deliveryDate: header.deliveryDate,
    setDeliveryDate: header.setDeliveryDate,
    deliveryPlace: header.deliveryPlace,
    setDeliveryPlace: header.setDeliveryPlace,
    paymentTerms: header.paymentTerms,
    setPaymentTerms: header.setPaymentTerms,
    items: items.items,
    attachments: attachments.attachments,
    recipientEmail: mail.recipientEmail,
    setRecipientEmail: mail.setRecipientEmail,
    showMailModal: mail.showMailModal,
    setShowMailModal: mail.setShowMailModal,
    partnerContacts: mail.partnerContacts,
    selectedContactId: mail.selectedContactId,
    isEmailRestrictedToContacts: company.isEmailRestrictedToContacts,
    handleContactSelect: mail.handleContactSelect,
    handleSalesPersonChange: header.handleSalesPersonChange,
    handlePartnerChange: partner.handlePartnerChange,
    handleItemChange: items.handleItemChange,
    handleItemTypeChange: items.handleItemTypeChange,
    handleAddItemRow: items.handleAddItemRow,
    handleRemoveItemRow: items.handleRemoveItemRow,
    handleMoveItemUp: items.handleMoveItemUp,
    handleMoveItemDown: items.handleMoveItemDown,
    handleAddAttachmentRow: attachments.handleAddAttachmentRow,
    handleRemoveAttachmentRow: attachments.handleRemoveAttachmentRow,
    handleFileSelection: attachments.handleFileSelection,
    handleAttachmentFileNameChange: attachments.handleAttachmentFileNameChange,
    handleAttachmentExternalUrlChange: attachments.handleAttachmentExternalUrlChange,
    calcSubTotal: amounts.calcSubTotal,
    calcGrossSubTotal: amounts.calcGrossSubTotal,
    calcDiscountTotal: amounts.calcDiscountTotal,
    calcTax: amounts.calcTax,
    calcTaxBreakdown: amounts.calcTaxBreakdown,
    calcTotal: amounts.calcTotal,
    handleFormSubmit,
    buildCurrentPayload,
    handleSingleMailSendAction: mail.handleSingleMailSendAction,
  };
}
