"use client";

import { useState } from "react";

import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { StatusPillTabs } from "../../_shared/ui/StatusPillTabs";
import { ListToolbar } from "../../_shared/ui/ListToolbar";
import { useDeepLinkId } from "../../_shared/hooks/use-deep-link-id";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import { MasterLoadErrorNotice } from "../../_shared/ui/MasterLoadErrorNotice";
import { Pagination } from "../../_shared/ui/Pagination";
import { SelectionBar } from "../../_shared/ui/SelectionBar";
import { usePayment } from "./_hooks/usePayment";
import { usePaymentActions } from "./_hooks/usePaymentActions";
import { PaymentSearchForm } from "./_components/PaymentSearchForm";
import { PaymentTable } from "./_components/PaymentTable";
import { CashDisbursementsPanel } from "./_components/CashDisbursementsPanel";
import { RefundsPanel } from "../../_shared/ui/RefundsPanel";
import { deletePurchaseRefund, listPurchaseRefunds } from "./_hooks/purchase-refund-api";
import { CreatePaymentModal } from "./_components/CreatePaymentModal";
import { PaymentDetailModal } from "./_components/PaymentDetailModal";
import { FirmBankingExportModal } from "./_components/FirmBankingExportModal";

export default function PurchasePaymentPage() {
  const { canCreate, canRead, canUpdate, canDelete, isPaymentWfEnabled, isPaymentDisbursementWfEnabled, loading: permsLoading } =
    usePagePermissions();
  // 支払一覧 / 支払(単体支払)
  const [tab, setTab] = useState<"payments" | "disbursements" | "refunds">("payments");

  const {
    payments,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    partners,
    message,
    setMessage,
    error,
    setError,
    isSubmitting,
    syncPayments,
    handleExportCSV,
    handleImportCSV,
    masterLoadFailures,
    listUrl,
  } = usePayment({ canRead, permsLoading });

  const {
    filterMode,
    setFilterMode,
    filterReconciliationStatus,
    setFilterReconciliationStatus,
    filters,
    setFilters,
    handleClearSearch,
    detail,
    handleOpenDetail,
    handleCloseDetail,
    isCreateModalOpen,
    createForm,
    candidateRecognitions,
    candidateItemReceipts,
    handleOpenCreateModal,
    handleCloseCreateModal,
    handleCreateFormPartnerChange,
    handleToggleCandidateRecognition,
    handleToggleCandidateItemReceipt,
    handleItemReceiptAmountChange,
    handleAddManualItem,
    handleRemoveManualItem,
    handleManualItemChange,
    setCreateForm,
    handleSubmitCreatePayment,
    handleRecordDisbursement,
    handleCancelDisbursement,
    handleDeletePayment,
    handleRegisterRefund,
    handleDeleteRefund,
    handleSubmitForApproval,
    handleCSVImportChange,
    handleDisbursementsCSVImportChange,
    selectedPaymentIds,
    paymentSelection,
    paymentSelectAll,
    handleToggleSelectPayment,
    isFirmBankingModalOpen,
    firmBankingTransferDate,
    setFirmBankingTransferDate,
    firmBankingPreview,
    isFirmBankingLoading,
    handleOpenFirmBankingModal,
    handleCloseFirmBankingModal,
    handlePreviewFirmBanking,
    handleDownloadFirmBanking,
  } = usePaymentActions({
    listUrl,
    syncPayments,
    handleImportCSV,
    setMessage,
    setError,
  });

  // 進捗確認など他画面からの`?openId=xxx`で該当の支払の詳細モーダルを開く
  useDeepLinkId(
    "openId",
    (id) => handleOpenDetail(id),
    !permsLoading && canRead,
  );

  if (permsLoading) {
    return <LoadingGate />;
  }

  if (!canRead) {
    return <AccessDeniedInline />;
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="💳 支払管理"
        description="承認済みの仕入を束ねて支払を確定し、支払消込を管理します。支払を介さない支払(単体支払)は「支払(単体支払)」タブで登録し、支払へ紐づけて消込できます。"
        actions={
          <>
            <button
              type="button"
              onClick={handleExportCSV}
              disabled={!canCreate}
              className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm disabled:bg-slate-100 disabled:text-slate-500 disabled:opacity-60"
            >
              📥 CSVダウンロード
            </button>
          </>
        }
      />

      {/* REQ-030 手順3b: 支払一覧 / 支払(単体支払)。単体支払は支払管理の中の機能(請求管理の入金(単体入金)のタブと同じ形) */}
      <div className="flex gap-2 border-b border-slate-200">
        {(
          [
            { key: "payments", label: "💳 支払一覧" },
            { key: "disbursements", label: "💸 支払(単体支払)" },
            // REQ-030 手順4b
            { key: "refunds", label: "💴 返金" },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`text-sm px-4 py-2 font-bold cursor-pointer border-b-2 -mb-px ${
              tab === t.key
                ? "border-indigo-600 text-indigo-800"
                : "border-transparent text-slate-800 hover:text-indigo-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "refunds" && (
        <RefundsPanel
          canDelete={canDelete}
          title="💴 返金(仕入先から)"
          description="払いすぎた支払について、仕入先から受け取った返金です。単体支払の返金は「支払(単体支払)」タブの一覧から、合計がマイナスの支払の返金は支払の詳細から登録します。登録すると仕訳(単体支払は「現金預金 / 仮払金」、支払は「現金預金 / 買掛金」)を自動で作ります。仕訳にした返金は削除できません。"
          listRefunds={listPurchaseRefunds}
          deleteRefund={deletePurchaseRefund}
        />
      )}

      {tab === "disbursements" && (
        <CashDisbursementsPanel canCreate={canCreate} canUpdate={canUpdate} canDelete={canDelete} />
      )}

      <MessageBanner message={message} error={error} />
      <MasterLoadErrorNotice failures={masterLoadFailures} />

      {tab === "payments" && (
      <div className="space-y-6">
        <PaymentSearchForm
          partners={partners}
          filters={filters}
          setFilters={setFilters}
          onClear={handleClearSearch}
        />

        <ListToolbar
          filters={
            <div className="flex flex-wrap gap-1">
              <StatusPillTabs
                options={[
                  { value: "all", label: "🌐 すべて" },
                  { value: "PER_TRANSACTION", label: "都度支払" },
                  { value: "PERIODIC", label: "締め支払" },
                ]}
                value={filterMode}
                onChange={setFilterMode}
              />
              <StatusPillTabs
                options={[
                  { value: "all", label: "消込: すべて" },
                  { value: "UNRECONCILED", label: "未消込" },
                  { value: "PARTIALLY_RECONCILED", label: "一部消込" },
                  { value: "RECONCILED", label: "消込完了" },
                ]}
                value={filterReconciliationStatus}
                onChange={setFilterReconciliationStatus}
              />
            </div>
          }
          actions={
            <>
              <span className="text-xs font-bold text-slate-700 bg-slate-200/60 px-2.5 py-1 rounded-full">
                該当件数:{" "}
                <span className="font-black text-indigo-600">{total}</span> 件
              </span>
              <button
                type="button"
                onClick={() =>
                  document
                    .getElementById("payment-csv-import-hidden-input")
                    ?.click()
                }
                disabled={!canCreate || isSubmitting}
                title={isPaymentWfEnabled ? "承認機能が有効なため、CSV は下書きで取り込みます。取り込んだ後に画面から承認を申請してください" : undefined}
                className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50"
              >
                📤 CSVインポート
              </button>
              {isPaymentWfEnabled && (
                <span className="text-xs text-slate-600">
                  承認機能が有効なため、CSV は下書きで取り込みます。取り込んだ後に画面から承認を申請してください
                </span>
              )}
              <input
                id="payment-csv-import-hidden-input"
                type="file"
                accept=".csv"
                className="hidden"
                disabled={!canCreate || isSubmitting}
                onChange={handleCSVImportChange}
              />
              {/* BUG-060: 支払消込(支払の記録)のCSV取込 */}
              <button
                type="button"
                onClick={() =>
                  document
                    .getElementById("payment-disbursements-csv-import-hidden-input")
                    ?.click()
                }
                disabled={!canCreate || isSubmitting || !!isPaymentDisbursementWfEnabled}
                title={
                  isPaymentDisbursementWfEnabled
                    ? "支払消込の承認機能有効時はCSVインポートを利用できません"
                    : "列: paymentHeaderId,paidDate,amount,method,memo"
                }
                className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50"
              >
                📤 支払消込CSVインポート
              </button>
              <input
                id="payment-disbursements-csv-import-hidden-input"
                type="file"
                accept=".csv"
                className="hidden"
                disabled={!canCreate || isSubmitting || !!isPaymentDisbursementWfEnabled}
                onChange={handleDisbursementsCSVImportChange}
              />
              <SelectionBar
                count={selectedPaymentIds.length}
                onClear={paymentSelection.clear}
                selectAll={
                  payments.length > 0
                    ? {
                        onSelectAll: () => void paymentSelectAll.selectAllMatching(),
                        loading: paymentSelectAll.loading,
                        disabled: !paymentSelectAll.available,
                        notice: paymentSelectAll.notice,
                      }
                    : undefined
                }
              />
              <button
                type="button"
                onClick={handleOpenFirmBankingModal}
                disabled={!canCreate || selectedPaymentIds.length === 0}
                className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                🏦 振込データ作成 ({selectedPaymentIds.length}件)
              </button>
              <button
                type="button"
                onClick={handleOpenCreateModal}
                disabled={!canCreate}
                className={`text-xs px-3 py-1.5 rounded font-bold transition-colors shadow-sm ${canCreate ? "bg-indigo-600 text-white hover:bg-indigo-700" : "bg-slate-300 text-slate-500 cursor-not-allowed"}`}
              >
                ➕ 支払を新規登録する
              </button>
            </>
          }
        />

        <PaymentTable
          payments={payments}
          partners={partners}
          onOpenDetail={handleOpenDetail}
          sortBy={sortBy}
          sortDirection={sortDirection}
          sortKeys={sortKeys}
          onSortChange={setSort}
          selectedPaymentIds={selectedPaymentIds}
          onToggleSelectPayment={(id) => {
            const payment = payments.find((p) => p.id === id);
            if (payment) handleToggleSelectPayment(payment);
          }}
          onTogglePageSelection={() => paymentSelection.togglePage(payments)}
          pageAllSelected={paymentSelection.isPageAllSelected(payments)}
          pageIndeterminate={paymentSelection.isPageIndeterminate(payments)}
        />

        <Pagination
          page={page}
          totalPages={totalPages}
          total={total}
          limit={limit}
          onPageChange={setPage}
          onLimitChange={setLimit}
        />
      </div>
      )}

      <CreatePaymentModal
        isOpen={isCreateModalOpen}
        partners={partners}
        createForm={createForm}
        setCreateForm={setCreateForm}
        candidateRecognitions={candidateRecognitions}
        candidateItemReceipts={candidateItemReceipts}
        onPartnerChange={handleCreateFormPartnerChange}
        onToggleRecognition={handleToggleCandidateRecognition}
        onToggleItemReceipt={handleToggleCandidateItemReceipt}
        onItemReceiptAmountChange={handleItemReceiptAmountChange}
        onAddManualItem={handleAddManualItem}
        onRemoveManualItem={handleRemoveManualItem}
        onManualItemChange={handleManualItemChange}
        onClose={handleCloseCreateModal}
        onSubmit={handleSubmitCreatePayment}
      />

      <PaymentDetailModal
        detail={detail}
        onClose={handleCloseDetail}
        onRecordDisbursement={handleRecordDisbursement}
        canRecordDisbursement={canCreate}
        // REQ-030 手順2: 支払消込の取消・支払の削除は支払の削除の権限(サーバーと同じ)
        onCancelDisbursement={canDelete ? handleCancelDisbursement : undefined}
        onDeletePayment={canDelete ? handleDeletePayment : undefined}
        // REQ-030 手順4b: 過払いの扱い(支払消込の承認が無効なら仮払金にする)と、合計がマイナスの支払への返金
        disbursementApprovalEnabled={!!isPaymentDisbursementWfEnabled}
        onRegisterRefund={canCreate ? handleRegisterRefund : undefined}
        onDeleteRefund={canDelete ? handleDeleteRefund : undefined}
        approvalEnabled={isPaymentWfEnabled}
        onSubmitForApproval={canUpdate ? handleSubmitForApproval : undefined}
      />

      <FirmBankingExportModal
        isOpen={isFirmBankingModalOpen}
        selectedCount={selectedPaymentIds.length}
        transferDate={firmBankingTransferDate}
        setTransferDate={setFirmBankingTransferDate}
        preview={firmBankingPreview}
        isLoading={isFirmBankingLoading}
        onPreview={handlePreviewFirmBanking}
        onDownload={handleDownloadFirmBanking}
        onClose={handleCloseFirmBankingModal}
        error={error}
      />
    </div>
  );
}
