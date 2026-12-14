import {
  SalesInvoiceRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  TaxCategoryLookup,
  SalesInvoiceFormPayload,
  DepartmentMaster,
} from "../_types";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { useSalesInvoiceFormHeader } from "./useSalesInvoiceFormHeader";
import { useSalesInvoiceItems } from "./useSalesInvoiceItems";
import { useSalesInvoiceAttachments } from "./useSalesInvoiceAttachments";
import { useSalesInvoiceOrderPicker } from "./useSalesInvoiceOrderPicker";
import { useSalesInvoiceMail } from "./useSalesInvoiceMail";
import { useSalesInvoiceCompany } from "./useSalesInvoiceCompany";
import { useSalesInvoicePartnerContacts } from "./useSalesInvoicePartnerContacts";
import { useSalesInvoiceInitialData } from "./useSalesInvoiceInitialData";
import { useSalesInvoiceAmounts } from "./useSalesInvoiceAmounts";
import { useSalesInvoiceCorrection } from "./useSalesInvoiceCorrection";

export type { PartnerContactOption } from "./useSalesInvoicePartnerContacts";

interface UseSalesInvoiceFormProps {
  editingId: string | null;
  invoiceId: string;
  partners: PartnerMaster[];
  products: ProductMaster[];
  userMaster: UserOption[];
  departments: DepartmentMaster[];
  taxCategories?: TaxCategoryLookup[];
  onSubmit: (formData: SalesInvoiceFormPayload) => void;
  fetchSpecialPrice: (partnerId: string, prodID: string, quantity: number) => Promise<number | null>;
  initialData?: SalesInvoiceRecord | null;
  // 追加要望L-2-a: 元の売上から「赤伝を起票」する場合の元伝票(新規フォームへプレフィルする)
  redSlipSource?: SalesInvoiceRecord | null;
  handleSingleMailSend?: (params: { invoiceId: string; recipientEmail: string }) => Promise<boolean>;
  currentUserEmployeeNumber?: string;
}

/**
 * `useQuoteForm.ts`と同じ構成の状態管理・副作用・イベントハンドラをsales_invoices向けに
 * 移植したもの。K-4-1でメール送信関連の状態を追加(Phase2時点では承認済み実装計画により
 * 除外していたが、見積・発注と揃える方針に変更)。「受注から選択」ピッカー(applyOrderSelection)も持つ。
 * この hook は組み合わせ役で、役割ごとの hook(`useSalesInvoice*.ts`)と同じ値を返します。
 * 呼び出し順は元の effect の実行順に合わせてあります(変えないこと)。
 */
export function useSalesInvoiceForm({
  editingId,
  invoiceId,
  partners,
  products,
  userMaster,
  departments,
  taxCategories = [],
  onSubmit,
  fetchSpecialPrice,
  initialData,
  redSlipSource,
  handleSingleMailSend,
  currentUserEmployeeNumber,
}: UseSalesInvoiceFormProps) {
  const confirm = useConfirm();
  const header = useSalesInvoiceFormHeader({ departments, userMaster });
  const items = useSalesInvoiceItems({
    partnerId: header.partnerId,
    products,
    fetchSpecialPrice,
  });
  const attachments = useSalesInvoiceAttachments();
  const orderPicker = useSalesInvoiceOrderPicker({ products, header, items });
  const mail = useSalesInvoiceMail({ invoiceId, handleSingleMailSend, confirm });
  // 会社設定の取得・宛先制限フラグ(effect)。連絡先の取得より前に呼ぶ
  const company = useSalesInvoiceCompany({ editingId });
  // 取引先の連絡先の取得(effect)
  const partnerContacts = useSalesInvoicePartnerContacts({
    partnerId: header.partnerId,
    setRecipientEmail: mail.setRecipientEmail,
  });
  // 初期データの反映(effect)。上の effect の後に呼ぶ
  useSalesInvoiceInitialData({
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
  });
  const amounts = useSalesInvoiceAmounts({
    items: items.items,
    taxCategories,
  });
  // 赤伝のプレフィルと元売上の候補(effect)。初期データの後に呼ぶ
  const correction = useSalesInvoiceCorrection({
    editingId,
    redSlipSource,
    currentUserEmployeeNumber,
    header,
    items,
  });

  const buildCurrentPayload = () => ({
    invoiceId,
    invoiceTitle: header.invoiceTitle,
    partnerId: header.partnerId,
    salesOrderId: header.salesOrderId,
    invoiceDate: header.invoiceDate,
    status: header.status,
    documentType: header.documentType,
    originalInvoiceId: header.originalInvoiceId,
    companyDepartment: header.salesPersonDepartment,
    salesPersonEmployeeNumber: header.salesPersonEmployeeNumber,
    inputPersonEmployeeNumber: header.inputPersonEmployeeNumber,
    memo: header.memo,
    companyName: company.companyName,
    companyAddress: company.companyAddress,
    companyTel: company.companyTel,
    companyFax: company.companyFax,
    paymentTerms: header.paymentTerms,
    projectId: header.projectId,
    items: items.items,
    attachments: attachments.attachments,
    selectedFiles: attachments.selectedFiles,
    totalAmount: amounts.calcTotal(),
    taxAmount: amounts.calcTax(),
  });

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(buildCurrentPayload());
  };

  return {
    originalCandidates: correction.originalCandidates,
    invoiceTitle: header.invoiceTitle,
    setInvoiceTitle: header.setInvoiceTitle,
    partnerId: header.partnerId,
    salesOrderId: header.salesOrderId,
    setSalesOrderId: header.setSalesOrderId,
    invoiceDate: header.invoiceDate,
    setInvoiceDate: header.setInvoiceDate,
    status: header.status,
    setStatus: header.setStatus,
    hasPendingUpdateRequest: header.hasPendingUpdateRequest,
    documentType: header.documentType,
    setDocumentType: header.setDocumentType,
    originalInvoiceId: header.originalInvoiceId,
    setOriginalInvoiceId: header.setOriginalInvoiceId,
    salesPersonEmployeeNumber: header.salesPersonEmployeeNumber,
    salesPersonDepartment: header.salesPersonDepartment,
    setSalesPersonDepartment: header.setSalesPersonDepartment,
    inputPersonEmployeeNumber: header.inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber: header.setInputPersonEmployeeNumber,
    memo: header.memo,
    setMemo: header.setMemo,
    projectId: header.projectId,
    setProjectId: header.setProjectId,
    companyName: company.companyName,
    setCompanyName: company.setCompanyName,
    companyAddress: company.companyAddress,
    setCompanyAddress: company.setCompanyAddress,
    companyTel: company.companyTel,
    setCompanyTel: company.setCompanyTel,
    companyFax: company.companyFax,
    setCompanyFax: company.setCompanyFax,
    paymentTerms: header.paymentTerms,
    setPaymentTerms: header.setPaymentTerms,
    items: items.items,
    attachments: attachments.attachments,
    showOrderPicker: orderPicker.showOrderPicker,
    setShowOrderPicker: orderPicker.setShowOrderPicker,
    openOrderPicker: orderPicker.openOrderPicker,
    applyOrderSelection: orderPicker.applyOrderSelection,
    recipientEmail: mail.recipientEmail,
    setRecipientEmail: mail.setRecipientEmail,
    showMailModal: mail.showMailModal,
    setShowMailModal: mail.setShowMailModal,
    partnerContacts: partnerContacts.partnerContacts,
    selectedContactId: partnerContacts.selectedContactId,
    isEmailRestrictedToContacts: company.isEmailRestrictedToContacts,
    handleContactSelect: partnerContacts.handleContactSelect,
    handleSingleMailSendAction: mail.handleSingleMailSendAction,
    handlePartnerChange: header.handlePartnerChange,
    handleSalesPersonChange: header.handleSalesPersonChange,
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
  };
}
