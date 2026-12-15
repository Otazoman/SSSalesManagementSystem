import { useState } from "react";
import type { ApplicantDepartmentOption } from "../../../types";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { usePurchaseRequisitionForm } from "./usePurchaseRequisitionForm";
import { usePurchaseRequisitionMasters } from "./usePurchaseRequisitionMasters";
import { usePurchaseRequisitionList } from "./usePurchaseRequisitionList";
import { usePurchaseRequisitionItems } from "./usePurchaseRequisitionItems";
import { usePurchaseRequisitionLoadActions } from "./usePurchaseRequisitionLoadActions";
import { usePurchaseRequisitionSaveActions } from "./usePurchaseRequisitionSaveActions";
import { usePurchaseRequisitionCsv } from "./usePurchaseRequisitionCsv";

interface UsePurchaseRequisitionOperationsProps {
  canRead: boolean;
  isPurchaseRequisitionWfEnabled: boolean;
  departments: ApplicantDepartmentOption[];
  permsLoading: boolean;
  // Item7残課題(見積へも展開)と同じ、申請者/入力者欄の新規作成時の既定値
  currentUserEmployeeNumber?: string;
}

// Item9 Phase3: master/product-structures(_hooks/useBomOperations.ts)のスタイルに倣い、
// 検索/CRUD/承認申請/CSVを1つのフックに集約する(見積の4分割は本機能の規模には過剰なため踏襲しない)
// TSK-019 19-10: 役割ごとの小さいフック(_hooks/usePurchaseRequisition*.ts)に分け、
// このフックは組み合わせ役として従来と同じ値を返す
export function usePurchaseRequisitionOperations({
  canRead,
  isPurchaseRequisitionWfEnabled,
  departments,
  permsLoading,
  currentUserEmployeeNumber,
}: UsePurchaseRequisitionOperationsProps) {
  const confirm = useConfirm();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 呼び出し順は元のフックのエフェクトの順(フォーム初期化 → マスタ取得 → 一覧の検索)に合わせる
  const form = usePurchaseRequisitionForm({ departments, currentUserEmployeeNumber, setError });
  const masters = usePurchaseRequisitionMasters({ canRead, permsLoading });
  const list = usePurchaseRequisitionList({ canRead, permsLoading });
  const items = usePurchaseRequisitionItems({ masters, form });
  const loadActions = usePurchaseRequisitionLoadActions({ form, items, setError });
  const saveActions = usePurchaseRequisitionSaveActions({
    form,
    items,
    masters,
    list,
    isPurchaseRequisitionWfEnabled,
    setMessage,
    setError,
    setIsSubmitting,
  });
  const csv = usePurchaseRequisitionCsv({ confirm, list, setMessage, setError, setIsSubmitting });

  return {
    page: list.page,
    setPage: list.setPage,
    limit: list.limit,
    setLimit: list.setLimit,
    total: list.total,
    totalPages: list.totalPages,
    requisitions: list.requisitions,
    previewRequisition: loadActions.previewRequisition,
    setPreviewRequisition: loadActions.setPreviewRequisition,
    handleOpenPreview: loadActions.handleOpenPreview,
    savedSummary: saveActions.savedSummary,
    setSavedSummary: saveActions.setSavedSummary,
    sortBy: list.sortKeys[0]?.key ?? null,
    sortDirection: list.sortKeys[0]?.direction ?? "asc",
    sortKeys: list.sortKeys,
    setSort: list.setSort,
    masterLoadFailures: masters.masterLoadFailures,
    allItems: masters.allItems,
    projects: masters.projects,
    orgDepartments: masters.orgDepartments,
    suppliers: masters.suppliers,
    userMaster: masters.userMaster,
    units: masters.units,
    taxCategories: masters.taxCategories,
    accounts: masters.accounts,
    partnerId: form.partnerId,
    setPartnerId: form.setPartnerId,
    partnerName: form.partnerName,
    setPartnerName: form.setPartnerName,
    partnerInputType: form.partnerInputType,
    onPartnerTypeChange: form.onPartnerTypeChange,
    onSupplierMasterSelect: items.onSupplierMasterSelect,
    projectId: form.projectId,
    setProjectId: form.setProjectId,
    isDirectShipment: form.isDirectShipment,
    setIsDirectShipment: form.setIsDirectShipment,
    directSalesOrderId: form.directSalesOrderId,
    applicantId: form.applicantId,
    setApplicantId: form.setApplicantId,
    inputPersonEmployeeNumber: form.inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber: form.setInputPersonEmployeeNumber,
    attachments: form.attachments,
    handleAddAttachmentRow: form.handleAddAttachmentRow,
    handleRemoveAttachmentRow: form.handleRemoveAttachmentRow,
    handleFileSelection: form.handleFileSelection,
    handleAttachmentFileNameChange: form.handleAttachmentFileNameChange,
    handleAttachmentExternalUrlChange: form.handleAttachmentExternalUrlChange,
    filterStatus: list.filterStatus,
    setFilterStatus: list.setFilterStatus,
    searchFilters: list.searchFilters,
    setSearchFilters: list.setSearchFilters,
    handleClearSearchFilters: list.handleClearSearchFilters,
    viewMode: form.viewMode,
    setViewMode: form.setViewMode,
    editingId: form.editingId,
    editingStatus: form.editingStatus,
    hasPendingUpdateRequest: form.hasPendingUpdateRequest,
    title: form.title,
    setTitle: form.setTitle,
    departmentSurrogateId: form.departmentSurrogateId,
    setDepartmentSurrogateId: form.setDepartmentSurrogateId,
    requestType: form.requestType,
    setRequestType: form.setRequestType,
    memo: form.memo,
    setMemo: form.setMemo,
    items: items.items,
    addItemRow: items.addItemRow,
    updateItemRow: items.updateItemRow,
    onItemTypeChange: items.onItemTypeChange,
    onItemMasterSelect: items.onItemMasterSelect,
    onItemQuantityChange: items.onItemQuantityChange,
    removeItemRow: items.removeItemRow,
    moveItemUp: items.moveItemUp,
    moveItemDown: items.moveItemDown,
    totalAmount: items.totalAmount,
    taxAmount: items.taxAmount,
    calcSubTotal: items.calcSubTotal,
    calcGrossSubTotal: items.calcGrossSubTotal,
    calcDiscountTotal: items.calcDiscountTotal,
    calcTax: items.calcTax,
    calcTaxBreakdown: items.calcTaxBreakdown,
    calcTotal: items.calcTotal,
    isApprovedEdit: saveActions.isApprovedEdit,
    isLocked: saveActions.isLocked,
    applicantDepartmentSurrogateId: form.applicantDepartmentSurrogateId,
    setApplicantDepartmentSurrogateId: form.setApplicantDepartmentSurrogateId,
    message,
    setMessage,
    error,
    setError,
    isSubmitting,
    handleClearForm: form.handleClearForm,
    handleSelectEdit: loadActions.handleSelectEdit,
    handlePrefillFromSalesOrder: loadActions.handlePrefillFromSalesOrder,
    handlePrefillFromPurchaseOrder: loadActions.handlePrefillFromPurchaseOrder,
    handlePrefillFromReorderSuggestion: loadActions.handlePrefillFromReorderSuggestion,
    handleCopyToNewDraft: loadActions.handleCopyToNewDraft,
    handleSubmit: saveActions.handleSubmit,
    handleSubmitForApproval: saveActions.handleSubmitForApproval,
    handleDeleteLink: saveActions.handleDeleteLink,
    handleDownloadCsv: csv.handleDownloadCsv,
    handleImportCsv: csv.handleImportCsv,
  };
}
