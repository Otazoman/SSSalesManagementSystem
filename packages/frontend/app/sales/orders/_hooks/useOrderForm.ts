import {
  OrderRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  TaxCategoryLookup,
  OrderFormPayload,
  DepartmentMaster,
} from "../_types";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { useOrderFormHeader } from "./useOrderFormHeader";
import { useOrderFormItems } from "./useOrderFormItems";
import { useOrderFormAttachments } from "./useOrderFormAttachments";
import { useOrderFormMail } from "./useOrderFormMail";
import { useOrderFormPartnerLinks } from "./useOrderFormPartnerLinks";
import { useOrderFormPartnerChange } from "./useOrderFormPartnerChange";
import { useOrderFormCompany } from "./useOrderFormCompany";
import { useOrderFormInitialData } from "./useOrderFormInitialData";
import { useOrderFormAmounts } from "./useOrderFormAmounts";

export type { PartnerContactOption } from "./useOrderFormPartnerLinks";
export { toItemDeliveryDate } from "./useOrderFormItems";

interface UseOrderFormProps {
  editingId: string | null;
  orderId: string;
  partners: PartnerMaster[];
  products: ProductMaster[];
  userMaster: UserOption[];
  departments: DepartmentMaster[];
  taxCategories?: TaxCategoryLookup[];
  onSubmit: (formData: OrderFormPayload) => void;
  fetchSpecialPrice: (partnerId: string, prodID: string, quantity: number) => Promise<number | null>;
  initialData?: Partial<OrderRecord> | null;
  handleSingleMailSend?: (params: { orderId: string; recipientEmail: string }) => Promise<boolean>;
  // Item7残課題: 入力担当者欄の新規作成時の既定値(ログインユーザー)
  currentUserEmployeeNumber?: string;
}

/**
 * Item7: quotes/_hooks/useQuoteForm.tsと同じ方針(状態管理・副作用・イベントハンドラを
 * 役割ごとの専用hookへ分離)。この hook は組み合わせ役で、同じ値を返します。
 * 呼び出し順は元の effect の実行順に合わせてあります(変えないこと)。
 * 受注には見積のvalidUntil(有効期限)相当の概念が無いため持たない。
 */
export function useOrderForm({
  editingId,
  orderId,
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
}: UseOrderFormProps) {
  const confirm = useConfirm();
  const header = useOrderFormHeader({ departments, userMaster });
  const items = useOrderFormItems({
    partnerId: header.partnerId,
    products,
    fetchSpecialPrice,
    deliveryDate: header.deliveryDate,
  });
  const attachments = useOrderFormAttachments();
  const mail = useOrderFormMail({ orderId, handleSingleMailSend, confirm });
  // 取引先の連絡先・納品先の取得(effect)を含むため、company より前に呼ぶ
  const partnerLinks = useOrderFormPartnerLinks({
    partnerId: header.partnerId,
    partners,
    setRecipientEmail: mail.setRecipientEmail,
  });
  const partnerChange = useOrderFormPartnerChange({
    partners,
    products,
    fetchSpecialPrice,
    header,
    items,
  });
  // 会社設定の取得(effect)を含む
  const company = useOrderFormCompany({ editingId });
  // 初期データの反映(effect)。上の effect の後に呼ぶ
  useOrderFormInitialData({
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
    partnerLinks,
    partnerChange,
  });
  const amounts = useOrderFormAmounts({
    items: items.items,
    taxCategories,
  });

  // BUG-075: ヘッダーの納期を変えた時に、明細の納期(空欄のもの)へも反映する
  const changeDeliveryDate = (value: string) => {
    header.setDeliveryDate(value);
    items.applyDeliveryDateToItems(value);
  };

  const buildCurrentPayload = () => ({
    orderId,
    orderTitle: header.orderTitle,
    partnerId: header.partnerId,
    sourceQuoteId: header.sourceQuoteId,
    orderDate: header.orderDate,
    status: header.status,
    companyDepartment: header.salesPersonDepartment,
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
    deliveryDestinationId: partnerLinks.deliveryDestinationId || null,
    paymentTerms: header.paymentTerms,
    projectId: header.projectId,
    isPrepaid: header.isPrepaid,
    prepaidAt: header.prepaidAt,
    transactionType: header.transactionType,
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
    orderTitle: header.orderTitle,
    setOrderTitle: header.setOrderTitle,
    partnerId: header.partnerId,
    sourceQuoteId: header.sourceQuoteId,
    orderDate: header.orderDate,
    setOrderDate: header.setOrderDate,
    status: header.status,
    setStatus: header.setStatus,
    hasPendingUpdateRequest: header.hasPendingUpdateRequest,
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
    // BUG-075: ヘッダーの納期を変えた時に、明細の納期(空欄のもの)へも反映する
    setDeliveryDate: changeDeliveryDate,
    deliveryPlace: header.deliveryPlace,
    setDeliveryPlace: header.setDeliveryPlace,
    deliveryDestinationId: partnerLinks.deliveryDestinationId,
    setDeliveryDestinationId: partnerLinks.setDeliveryDestinationId,
    deliveryDestinations: partnerLinks.deliveryDestinations,
    paymentTerms: header.paymentTerms,
    setPaymentTerms: header.setPaymentTerms,
    isPrepaid: header.isPrepaid,
    setIsPrepaid: header.setIsPrepaid,
    prepaidAt: header.prepaidAt,
    setPrepaidAt: header.setPrepaidAt,
    transactionType: header.transactionType,
    setTransactionType: header.setTransactionType,
    items: items.items,
    attachments: attachments.attachments,
    recipientEmail: mail.recipientEmail,
    setRecipientEmail: mail.setRecipientEmail,
    showMailModal: mail.showMailModal,
    setShowMailModal: mail.setShowMailModal,
    partnerContacts: partnerLinks.partnerContacts,
    selectedContactId: partnerLinks.selectedContactId,
    isEmailRestrictedToContacts: company.isEmailRestrictedToContacts,
    handleContactSelect: partnerLinks.handleContactSelect,
    handleSalesPersonChange: header.handleSalesPersonChange,
    handlePartnerChange: partnerChange.handlePartnerChange,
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
