import type {
  PurchaseRecognitionRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  TaxCategoryLookup,
  PurchaseRecognitionFormPayload,
  DepartmentMaster,
} from "../_types";
import { usePurchaseRecognitionFormState } from "./usePurchaseRecognitionFormState";
import { usePurchaseRecognitionPartnerPerson } from "./usePurchaseRecognitionPartnerPerson";
import { usePurchaseRecognitionInitialLoad } from "./usePurchaseRecognitionInitialLoad";
import { usePurchaseRecognitionItems } from "./usePurchaseRecognitionItems";
import { usePurchaseRecognitionAttachments } from "./usePurchaseRecognitionAttachments";
import { usePurchaseRecognitionOrderPicker } from "./usePurchaseRecognitionOrderPicker";
import { usePurchaseRecognitionRedSlip } from "./usePurchaseRecognitionRedSlip";
import { usePurchaseRecognitionOriginalCandidates } from "./usePurchaseRecognitionOriginalCandidates";

interface UsePurchaseRecognitionFormProps {
  editingId: string | null;
  recognitionId: string;
  partners: PartnerMaster[];
  products: ProductMaster[];
  userMaster: UserOption[];
  departments: DepartmentMaster[];
  taxCategories?: TaxCategoryLookup[];
  onSubmit: (formData: PurchaseRecognitionFormPayload) => void;
  initialData?: PurchaseRecognitionRecord | null;
  // 追加要望L-2-a: 元の仕入から「赤伝を起票」する場合の元伝票(新規フォームへプレフィルする)
  redSlipSource?: PurchaseRecognitionRecord | null;
  currentUserEmployeeNumber?: string;
}

/**
 * sales/invoices/_hooks/useSalesInvoiceForm.tsと同じ構成の状態管理・副作用・イベントハンドラを
 * purchase_recognitions向けに移植したもの。メール送信・Ver.UP関連の状態は対象外
 * (承認済み実装計画により除外)。代わりに「発注から選択」ピッカー(applyOrderSelection)を持つ。
 * 発注側には特別単価API(fetchSpecialPrice相当)が存在しないため、マスタ選択時の単価自動補完は行わない
 * (purchase/orders/_hooks/usePurchaseOrderOperations.tsと同じ方針)。
 */
export function usePurchaseRecognitionForm({
  editingId,
  recognitionId,
  partners,
  products,
  userMaster,
  departments,
  taxCategories = [],
  onSubmit,
  initialData,
  redSlipSource,
  currentUserEmployeeNumber,
}: UsePurchaseRecognitionFormProps) {
  // 呼び出し順は元のフックのエフェクトの順(新規/編集の初期化 → 税の端数 → 赤伝 → 元伝票候補)に合わせる
  const state = usePurchaseRecognitionFormState();
  const {
    recognitionTitle,
    setRecognitionTitle,
    partnerId,
    orderId,
    setOrderId,
    recognitionDate,
    setRecognitionDate,
    status,
    setStatus,
    documentType,
    setDocumentType,
    originalRecognitionId,
    setOriginalRecognitionId,
    purchasePersonEmployeeNumber,
    purchasePersonDepartment,
    setPurchasePersonDepartment,
    inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber,
    memo,
    setMemo,
    projectId,
    setProjectId,
    receiptIds,
    setReceiptIds,
    companyName,
    setCompanyName,
    companyAddress,
    setCompanyAddress,
    companyTel,
    setCompanyTel,
    companyFax,
    setCompanyFax,
    paymentTerms,
    setPaymentTerms,
    items,
    attachments,
    selectedFiles,
    showOrderPicker,
    setShowOrderPicker,
    hasPendingUpdateRequest,
  } = state;

  const { handlePartnerChange, handlePurchasePersonChange } = usePurchaseRecognitionPartnerPerson({
    state,
    departments,
    userMaster,
  });
  usePurchaseRecognitionInitialLoad({
    state,
    editingId,
    initialData,
    partners,
    products,
    userMaster,
    departments,
    currentUserEmployeeNumber,
  });
  const itemRows = usePurchaseRecognitionItems({ state, products, taxCategories });
  const {
    handleItemChange,
    handleItemTypeChange,
    handleAddItemRow,
    handleRemoveItemRow,
    handleMoveItemUp,
    handleMoveItemDown,
    calcSubTotal,
    calcGrossSubTotal,
    calcDiscountTotal,
    calcTax,
    calcTaxBreakdown,
    calcTotal,
  } = itemRows;
  const attachmentRows = usePurchaseRecognitionAttachments({ state });
  const {
    handleAddAttachmentRow,
    handleRemoveAttachmentRow,
    handleFileSelection,
    handleAttachmentFileNameChange,
    handleAttachmentExternalUrlChange,
  } = attachmentRows;
  const { openOrderPicker, applyOrderSelection } = usePurchaseRecognitionOrderPicker({
    state,
    products,
    handlePartnerChange,
  });
  usePurchaseRecognitionRedSlip({ state, editingId, redSlipSource, currentUserEmployeeNumber });
  const { originalCandidates } = usePurchaseRecognitionOriginalCandidates({
    partnerId,
    documentType,
  });

  const buildCurrentPayload = () => ({
    recognitionId,
    recognitionTitle,
    partnerId,
    orderId,
    recognitionDate,
    status,
    documentType,
    originalRecognitionId,
    companyDepartment: purchasePersonDepartment,
    purchasePersonEmployeeNumber,
    inputPersonEmployeeNumber,
    memo,
    companyName,
    companyAddress,
    companyTel,
    companyFax,
    paymentTerms,
    projectId,
    receiptIds,
    items,
    attachments,
    selectedFiles,
    totalAmount: calcTotal(),
    taxAmount: calcTax(),
  });

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(buildCurrentPayload());
  };

  return {
    originalCandidates,
    recognitionTitle,
    hasPendingUpdateRequest,
    setRecognitionTitle,
    partnerId,
    orderId,
    setOrderId,
    recognitionDate,
    setRecognitionDate,
    status,
    setStatus,
    documentType,
    setDocumentType,
    originalRecognitionId,
    setOriginalRecognitionId,
    purchasePersonEmployeeNumber,
    purchasePersonDepartment,
    setPurchasePersonDepartment,
    inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber,
    memo,
    setMemo,
    projectId,
    setProjectId,
    receiptIds,
    setReceiptIds,
    companyName,
    setCompanyName,
    companyAddress,
    setCompanyAddress,
    companyTel,
    setCompanyTel,
    companyFax,
    setCompanyFax,
    paymentTerms,
    setPaymentTerms,
    items,
    attachments,
    showOrderPicker,
    setShowOrderPicker,
    openOrderPicker,
    applyOrderSelection,
    handlePartnerChange,
    handlePurchasePersonChange,
    handleItemChange,
    handleItemTypeChange,
    handleAddItemRow,
    handleRemoveItemRow,
    handleMoveItemUp,
    handleMoveItemDown,
    handleAddAttachmentRow,
    handleRemoveAttachmentRow,
    handleFileSelection,
    handleAttachmentFileNameChange,
    handleAttachmentExternalUrlChange,
    calcSubTotal,
    calcGrossSubTotal,
    calcDiscountTotal,
    calcTax,
    calcTaxBreakdown,
    calcTotal,
    handleFormSubmit,
    buildCurrentPayload,
  };
}
