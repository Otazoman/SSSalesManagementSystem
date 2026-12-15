import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { useBillingDetailMail } from "./useBillingDetailMail";
import { useBillingList } from "./useBillingList";
import { useBillingBulkMail } from "./useBillingBulkMail";
import { useBillingCreate } from "./useBillingCreate";
import { useBillingRecordActions } from "./useBillingRecordActions";

// 既存の取り込み元(画面部品)を変えないための再公開
export type { PartnerContactOption } from "./useBillingDetailMail";
export type { ManualBillingItemForm } from "./useBillingCreate";

interface UseBillingActionsProps {
  syncBillings: (filters: Record<string, string>) => Promise<void>;
  handleImportCSV: (file: File, url?: string) => Promise<boolean>;
  setMessage: (msg: string) => void;
  setError: (msg: string) => void;
  /** 一覧の適用中の検索条件の一覧URL(条件に合う全件の選択に使う) */
  listUrl?: string | null;
}

// Item8 Phase4: sales/invoices/_hooks/useSalesInvoiceListActions.tsと同じ方針。
// 請求は編集フォームを持たず、一覧・作成モーダル・詳細モーダルの3画面構成とする
// 組み合わせ役。役割ごとの hook(_hooks/useBilling*.ts)を呼び、画面に必要な値を返す
export function useBillingActions({
  syncBillings,
  handleImportCSV,
  setMessage,
  setError,
  listUrl,
}: UseBillingActionsProps) {
  const confirm = useConfirm();
  // 詳細・単発メールの hook は、一覧の hook より先に呼ぶ(設定取得の effect の順序を元と同じにするため)
  const detailMail = useBillingDetailMail({ confirm, setMessage, setError });
  const list = useBillingList({ syncBillings, handleImportCSV, confirm });
  const bulkMail = useBillingBulkMail({
    confirm,
    setMessage,
    setError,
    setIsMailSending: detailMail.setIsMailSending,
    resetKey: list.appliedFilterKey,
    listUrl,
  });
  const create = useBillingCreate({
    setMessage,
    setError,
    refreshBillings: list.refreshBillings,
  });
  const records = useBillingRecordActions({
    confirm,
    setMessage,
    setError,
    handleOpenDetail: detailMail.handleOpenDetail,
    handleCloseDetail: detailMail.handleCloseDetail,
    refreshBillings: list.refreshBillings,
  });

  return {
    handlePaymentReceiptsCSVImportChange: list.handlePaymentReceiptsCSVImportChange,
    filterMode: list.filterMode,
    setFilterMode: list.setFilterMode,
    filterReconciliationStatus: list.filterReconciliationStatus,
    setFilterReconciliationStatus: list.setFilterReconciliationStatus,
    filters: list.filters,
    setFilters: list.setFilters,
    handleClearSearch: list.handleClearSearch,
    detail: detailMail.detail,
    handleOpenDetail: detailMail.handleOpenDetail,
    handleCloseDetail: detailMail.handleCloseDetail,
    isCreateModalOpen: create.isCreateModalOpen,
    createForm: create.createForm,
    candidateInvoices: create.candidateInvoices,
    handleOpenCreateModal: create.handleOpenCreateModal,
    handleCloseCreateModal: create.handleCloseCreateModal,
    handleCreateFormPartnerChange: create.handleCreateFormPartnerChange,
    handleToggleCandidateInvoice: create.handleToggleCandidateInvoice,
    handleAddManualItem: create.handleAddManualItem,
    handleRemoveManualItem: create.handleRemoveManualItem,
    handleManualItemChange: create.handleManualItemChange,
    setCreateForm: create.setCreateForm,
    handleSubmitCreateBilling: create.handleSubmitCreateBilling,
    handleGeneratePDF: records.handleGeneratePDF,
    handleSubmitForApproval: records.handleSubmitForApproval,
    handleRecordPaymentReceipt: records.handleRecordPaymentReceipt,
    handleCancelPaymentReceipt: records.handleCancelPaymentReceipt,
    handleRegisterRefund: records.handleRegisterRefund,
    handleDeleteRefund: records.handleDeleteRefund,
    handleDeleteBilling: records.handleDeleteBilling,
    handleCSVImportChange: list.handleCSVImportChange,
    showMailModal: detailMail.showMailModal,
    setShowMailModal: detailMail.setShowMailModal,
    recipientEmail: detailMail.recipientEmail,
    setRecipientEmail: detailMail.setRecipientEmail,
    partnerContacts: detailMail.partnerContacts,
    contactMasterLoadFailures: detailMail.masterLoadFailures,
    selectedContactId: detailMail.selectedContactId,
    handleContactSelect: detailMail.handleContactSelect,
    isMailSending: detailMail.isMailSending,
    isEmailRestrictedToContacts: detailMail.isEmailRestrictedToContacts,
    handleSendEmail: detailMail.handleSendEmail,
    handleQuickSendEmail: detailMail.handleQuickSendEmail,
    selectedBillingIds: bulkMail.selectedBillingIds,
    billingSelection: bulkMail.billingSelection,
    billingSelectAll: bulkMail.billingSelectAll,
    handleToggleSelectBilling: bulkMail.handleToggleSelectBilling,
    handleBulkMailSendAction: bulkMail.handleBulkMailSendAction,
  };
}
