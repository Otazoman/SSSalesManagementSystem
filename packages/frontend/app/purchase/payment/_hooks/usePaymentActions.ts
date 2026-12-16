import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { usePaymentDetail } from "./usePaymentDetail";
import { usePaymentList } from "./usePaymentList";
import { usePaymentFirmBanking } from "./usePaymentFirmBanking";
import { usePaymentCreate } from "./usePaymentCreate";
import { usePaymentRecordActions } from "./usePaymentRecordActions";

// 既存の取り込み元(画面部品)を変えないための再公開
export type { ItemReceiptSelectionForm, ManualPaymentItemForm } from "./usePaymentCreate";
export type { FirmBankingPreviewResult } from "./usePaymentFirmBanking";

interface UsePaymentActionsProps {
  syncPayments: (filters: Record<string, string>) => Promise<void>;
  handleImportCSV: (file: File, url?: string) => Promise<boolean>;
  setMessage: (msg: string) => void;
  setError: (msg: string) => void;
  /** 適用中の検索条件の一覧URL(条件に合う全件の選択に使う) */
  listUrl?: string | null;
}

// Item10 Phase5: sales/billing/_hooks/useBillingActions.tsと同じ方針。
// 支払は編集フォームを持たず、一覧・作成モーダル・詳細モーダルの3画面構成とする
// 組み合わせ役。役割ごとの hook(_hooks/usePayment*.ts)を呼び、画面に必要な値を返す
export function usePaymentActions({
  listUrl,
  syncPayments,
  handleImportCSV,
  setMessage,
  setError,
}: UsePaymentActionsProps) {
  const confirm = useConfirm();
  const detail = usePaymentDetail({ setError });
  const list = usePaymentList({ syncPayments, handleImportCSV, confirm });
  const firm = usePaymentFirmBanking({
    setMessage,
    setError,
    refreshPayments: list.refreshPayments,
    resetKey: list.appliedFilterKey,
    listUrl,
  });
  const create = usePaymentCreate({
    setMessage,
    setError,
    refreshPayments: list.refreshPayments,
  });
  const records = usePaymentRecordActions({
    confirm,
    setMessage,
    setError,
    handleOpenDetail: detail.handleOpenDetail,
    setDetail: detail.setDetail,
    refreshPayments: list.refreshPayments,
  });

  return {
    handleDisbursementsCSVImportChange: list.handleDisbursementsCSVImportChange,
    filterMode: list.filterMode,
    setFilterMode: list.setFilterMode,
    filterReconciliationStatus: list.filterReconciliationStatus,
    setFilterReconciliationStatus: list.setFilterReconciliationStatus,
    filters: list.filters,
    setFilters: list.setFilters,
    handleClearSearch: list.handleClearSearch,
    detail: detail.detail,
    handleOpenDetail: detail.handleOpenDetail,
    handleCloseDetail: detail.handleCloseDetail,
    isCreateModalOpen: create.isCreateModalOpen,
    createForm: create.createForm,
    candidateRecognitions: create.candidateRecognitions,
    candidateItemReceipts: create.candidateItemReceipts,
    handleOpenCreateModal: create.handleOpenCreateModal,
    handleCloseCreateModal: create.handleCloseCreateModal,
    handleCreateFormPartnerChange: create.handleCreateFormPartnerChange,
    handleToggleCandidateRecognition: create.handleToggleCandidateRecognition,
    handleToggleCandidateItemReceipt: create.handleToggleCandidateItemReceipt,
    handleItemReceiptAmountChange: create.handleItemReceiptAmountChange,
    handleAddManualItem: create.handleAddManualItem,
    handleRemoveManualItem: create.handleRemoveManualItem,
    handleManualItemChange: create.handleManualItemChange,
    setCreateForm: create.setCreateForm,
    handleSubmitCreatePayment: create.handleSubmitCreatePayment,
    handleRecordDisbursement: records.handleRecordDisbursement,
    handleCancelDisbursement: records.handleCancelDisbursement,
    handleDeletePayment: records.handleDeletePayment,
    handleRegisterRefund: records.handleRegisterRefund,
    handleDeleteRefund: records.handleDeleteRefund,
    handleSubmitForApproval: records.handleSubmitForApproval,
    handleCSVImportChange: list.handleCSVImportChange,
    selectedPaymentIds: firm.selectedPaymentIds,
    paymentSelectAll: firm.paymentSelectAll,
    paymentSelection: firm.paymentSelection,
    handleToggleSelectPayment: firm.handleToggleSelectPayment,
    isFirmBankingModalOpen: firm.isFirmBankingModalOpen,
    firmBankingTransferDate: firm.firmBankingTransferDate,
    setFirmBankingTransferDate: firm.setFirmBankingTransferDate,
    firmBankingPreview: firm.firmBankingPreview,
    isFirmBankingLoading: firm.isFirmBankingLoading,
    handleOpenFirmBankingModal: firm.handleOpenFirmBankingModal,
    handleCloseFirmBankingModal: firm.handleCloseFirmBankingModal,
    handlePreviewFirmBanking: firm.handlePreviewFirmBanking,
    handleDownloadFirmBanking: firm.handleDownloadFirmBanking,
  };
}
