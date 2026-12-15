"use client";

import { useDiscardGuard } from "../../_shared/ui/DiscardGuard";
import { useEffect, useState } from "react";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { StatusPillTabs } from "../../_shared/ui/StatusPillTabs";
import { ListToolbar } from "../../_shared/ui/ListToolbar";
import { Button } from "../../_shared/ui/Button";
import { SavedSummaryModal } from "../../_shared/ui/SavedSummaryModal";
import { useSearchParams } from "next/navigation";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { usePermissionContext } from "../../_shared/app/permission-context";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import { MasterLoadErrorNotice } from "../../_shared/ui/MasterLoadErrorNotice";
import { Pagination } from "../../_shared/ui/Pagination";
import { useOrders } from "./_hooks/useOrders";
import { useOrderListActions } from "./_hooks/useOrderListActions";
import { useOrderSaveActions } from "./_hooks/useOrderSaveActions";
import { OrderSearchForm } from "./_components/OrderSearchForm";
import { OrderTable } from "./_components/OrderTable";
import { OrderForm } from "./_components/OrderForm";
import { OrderPreview } from "./_components/OrderPreview";
import { QuotePickerModal } from "./_components/QuotePickerModal";
import { BulkShipmentPlanModal } from "./_components/BulkShipmentPlanModal";
import { DocumentCopyPickerModal } from "../../_shared/ui/DocumentCopyPickerModal";
import { SelectionBar } from "../../_shared/ui/SelectionBar";

export default function SalesOrdersPage() {
  const {
    canCreate,
    canRead,
    canUpdate,
    canDelete,
    isSalesOrderWfEnabled,
    // 追加要望F: 申請部門選択用。useOrders()側の`departments`(自社部門マスタ、受注の
    // 「貴社担当部門」欄向け)と名前が衝突するためエイリアスする。
    departments: applicantDepartments = [],
    loading: permsLoading,
  } = usePagePermissions();

  const { user: currentUser } = usePermissionContext();

  // 追加要望F: 複数部門所属時の申請部門選択(初期値は所属部門の先頭=従来の暗黙動作と同じ)。
  // applicantDepartmentsはusePagePermissions()から非同期に取得されるため、useState初期値
  // だけでは反映されない場合がある。ロード完了後にuseEffectで未選択(null)の場合のみ
  // 先頭部門を補完する(ユーザーが既に選択した値は上書きしない)。
  const [applicantDepartmentSurrogateId, setApplicantDepartmentSurrogateId] =
    useState<string | null>(null);
  // 新規要望(2026-10-19): ヘッダーの「過去の受注から作成」で開く選択モーダル
  const [showCopyPicker, setShowCopyPicker] = useState(false);
  useEffect(() => {
    if (
      applicantDepartmentSurrogateId === null &&
      applicantDepartments.length > 0
    ) {
      setApplicantDepartmentSurrogateId(applicantDepartments[0].surrogateId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicantDepartments]);

  const {
    orders,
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
    departments,
    products,
    userMaster,
    units,
    taxCategories,
    accounts,
    projects,
    message,
    setMessage,
    error,
    setError,
    warning,
    setWarning,
    isSubmitting,
    setIsSubmitting,
    isMailSending,
    syncOrders,
    handleImportCSV,
    handleExportCSV,
    handleDeleteOrder,
    handleSubmitForApproval,
    handleRetryBackorder,
    handleSingleMailSend,
    handleBulkMailSend,
    fetchSpecialPrice,
    masterLoadFailures,
    listUrl,
  } = useOrders({ canRead, permsLoading });

  const {
    viewMode,
    setViewMode,
    filterStatus,
    setFilterStatus,
    selectedOrderIds,
    orderSelection,
    orderSelectAll,
    previewOrder,
    setPreviewOrder,
    showQuotePicker,
    setShowQuotePicker,
    showBulkShipmentModal,
    setShowBulkShipmentModal,
    handleOpenBulkShipmentModal,
    editingId,
    setEditingId,
    orderId,
    setOrderId,
    initialFormData,
    filters,
    setFilters,
    handleClearSearch,
    handleOpenNewForm,
    handlePrefillFromQuote,
    handleCopyToNewForm,
    handleOpenEditForm,
    handleOpenPreview,
    handleCSVImportChange,
    handleGeneratePDF,
    handleSubmitForApprovalAction,
    handleRetryBackorderAction,
    handleDeleteAction,
    handleBulkMailSendAction,
  } = useOrderListActions({
    canDelete,
    syncOrders,
    handleImportCSV,
    handleDeleteOrder,
    handleSubmitForApproval,
    handleRetryBackorder,
    handleBulkMailSend,
    setMessage,
    setError,
    applicantDepartmentSurrogateId,
    listUrl,
  });

  const {
    savedOrderSummary,
    setSavedOrderSummary,
    handleFormSubmitAction,
    handleSubmitApprovedEditAction,
  } = useOrderSaveActions({
    partners,
    editingId,
    setEditingId,
    setOrderId,
    setViewMode,
    filters,
    filterStatus,
    syncOrders,
    setError,
    setMessage,
    setWarning,
    setIsSubmitting,
    applicantDepartmentSurrogateId,
  });

  const urlSearchParams = useSearchParams();
  const urlEditId = urlSearchParams.get("editId");

  useEffect(() => {
    if (urlEditId) {
      void handleOpenEditForm(urlEditId);
      const url = new URL(window.location.href);
      url.searchParams.delete("editId");
      window.history.replaceState({}, "", url.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlEditId]);

  const guard = useDiscardGuard(`${viewMode}-${editingId}`);

  if (permsLoading) {
    return <LoadingGate />;
  }

  if (!canRead) {
    return <AccessDeniedInline />;
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="📋 受注管理"
        description="見積を起点とした受注データの新規登録・修正、決裁・承認申請および関連する証跡ファイルの管理を行います。"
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
            {viewMode === "FORM" && (
              <button
                type="button"
                onClick={async () => {
                  if ((await guard.confirmDiscard())) setViewMode("LIST");
                }}
                className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm"
              >
                ↩ 一覧画面へ戻る
              </button>
            )}
          </>
        }
      />

      <MessageBanner message={message} error={error} warning={warning} />
      <MasterLoadErrorNotice failures={masterLoadFailures} />

      {viewMode === "LIST" ? (
        <div className="space-y-6">
          <OrderSearchForm
            partners={partners}
            products={products}
            userMaster={userMaster}
            filters={filters}
            setFilters={setFilters}
            onClear={handleClearSearch}
          />

          <ListToolbar
            filters={
              <StatusPillTabs
                options={[
                  { value: "all", label: "🌐 すべて" },
                  { value: "DRAFT", label: "⚪ 下書き" },
                  { value: "PENDING_APPROVAL", label: "🟡 承認申請中" },
                  { value: "APPROVED", label: "🟢 承認済み・確定" },
                  { value: "PENDING_DELETION", label: "🔴 削除申請中" },
                ]}
                value={filterStatus}
                onChange={setFilterStatus}
              />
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
                    document.getElementById("csv-import-hidden-input")?.click()
                  }
                  disabled={!canCreate || isSubmitting}
                  title={
                    isSalesOrderWfEnabled
                      ? "承認機能が有効なため、CSV は下書きで取り込みます。取り込んだ後に画面から承認を申請してください"
                      : undefined
                  }
                  className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50"
                >
                  📤 CSVインポート
                </button>
                {isSalesOrderWfEnabled && (
                  <span className="text-xs text-slate-600">
                    承認機能が有効なため、CSV は下書きで取り込みます。取り込んだ後に画面から承認を申請してください
                  </span>
                )}
                <input
                  id="csv-import-hidden-input"
                  type="file"
                  accept=".csv"
                  className="hidden"
                  disabled={!canCreate || isSubmitting}
                  onChange={handleCSVImportChange}
                />
                <Button
                  size="sm"
                  onClick={handleBulkMailSendAction}
                  disabled={!canUpdate || selectedOrderIds.length === 0 || isMailSending}
                >
                  {isMailSending
                    ? "SMTP送信中..."
                    : `選択したデータをメール一括送信 (${selectedOrderIds.length}件) 🚀`}
                </Button>
                <SelectionBar
                  count={selectedOrderIds.length}
                  onClear={orderSelection.clear}
                  selectAll={
                    orders.length > 0
                      ? {
                          onSelectAll: () => void orderSelectAll.selectAllMatching(),
                          loading: orderSelectAll.loading,
                          disabled: !orderSelectAll.available,
                          notice: orderSelectAll.notice,
                        }
                      : undefined
                  }
                />
                <Button
                  variant="success"
                  size="sm"
                  onClick={handleOpenBulkShipmentModal}
                  disabled={!canUpdate || selectedOrderIds.length === 0}
                >
                  🚚📦 出荷指示/出庫を一括作成 ({selectedOrderIds.length}件)
                </Button>
                <button
                  type="button"
                  onClick={() => setShowQuotePicker(true)}
                  disabled={!canCreate}
                  className={`text-xs px-3 py-1.5 rounded font-bold transition-colors shadow-sm border ${canCreate ? "bg-white border-indigo-300 text-indigo-700 hover:bg-indigo-50" : "bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed opacity-60"}`}
                >
                  📄 見積から受注を作成
                </button>
                <button
                  type="button"
                  onClick={() => setShowCopyPicker(true)}
                  disabled={!canCreate}
                  className={`text-xs px-3 py-1.5 rounded font-bold transition-colors shadow-sm border ${canCreate ? "bg-white border-indigo-300 text-indigo-700 hover:bg-indigo-50" : "bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed opacity-60"}`}
                >
                  📋 過去の受注から作成
                </button>
                <button
                  type="button"
                  onClick={handleOpenNewForm}
                  disabled={!canCreate}
                  className={`text-xs px-3 py-1.5 rounded font-bold transition-colors shadow-sm ${canCreate ? "bg-indigo-600 text-white hover:bg-indigo-700" : "bg-slate-300 text-slate-500 cursor-not-allowed"}`}
                >
                  ➕ 受注を新規登録・申請する
                </button>
              </>
            }
          />

          <OrderTable
            approvalEnabled={isSalesOrderWfEnabled}
            orders={orders}
            partners={partners}
            userMaster={userMaster}
            selectedOrderIds={selectedOrderIds}
            onSelectToggle={(id) => {
              const order = orders.find((o) => o.id === id);
              if (order) orderSelection.toggle(order);
            }}
            onTogglePage={() => orderSelection.togglePage(orders)}
            pageAllSelected={orderSelection.isPageAllSelected(orders)}
            pageIndeterminate={orderSelection.isPageIndeterminate(orders)}
            onOpenEditForm={handleOpenEditForm}
            onDeleteOrder={handleDeleteAction}
            onCopyOrder={handleCopyToNewForm}
            canCreate={canCreate}
            onOpenPreview={handleOpenPreview}
            canUpdate={canUpdate}
            canDelete={canDelete}
            sortBy={sortBy}
            sortDirection={sortDirection}
            sortKeys={sortKeys}
            onSortChange={setSort}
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
      ) : (
        <div className="contents" {...guard.scopeProps}>
          <OrderForm
            editingId={editingId}
            canCreate={canCreate}
            canUpdate={canUpdate}
            orderId={orderId}
            partners={partners}
            products={products}
            userMaster={userMaster}
            units={units}
            taxCategories={taxCategories}
            accounts={accounts}
            projects={projects}
            onBackToList={() => setViewMode("LIST")}
            onSubmit={handleFormSubmitAction}
            isSubmitting={isSubmitting}
            isSalesOrderWfEnabled={isSalesOrderWfEnabled}
            onSubmitForApproval={handleSubmitForApprovalAction}
            onRetryBackorder={handleRetryBackorderAction}
            onSubmitApprovedEdit={handleSubmitApprovedEditAction}
            onGeneratePDF={handleGeneratePDF}
            fetchSpecialPrice={fetchSpecialPrice}
            initialData={initialFormData}
            handleSingleMailSend={handleSingleMailSend}
            mailError={error}
            isMailSending={isMailSending}
            currentUserEmployeeNumber={currentUser?.employeeNumber}
            departments={departments}
            applicantDepartments={applicantDepartments}
            applicantDepartmentSurrogateId={applicantDepartmentSurrogateId}
            setApplicantDepartmentSurrogateId={
              setApplicantDepartmentSurrogateId
            }
          />
        </div>
      )}

      {savedOrderSummary && (
        <SavedSummaryModal
          title="受注データを保存しました"
          warning={warning}
          codeLabel="受注管理コード"
          partnerLabel="得意先名"
          summary={savedOrderSummary}
          previewLabel="👁️ 保存した受注をプレビューで確認"
          // 下書きのときだけ承認申請/確定のボタンを出す(承認・確定済みは申請できないため)
          approveLabel={
            savedOrderSummary.status === "DRAFT"
              ? isSalesOrderWfEnabled
                ? "🚀 このまま承認を申請する"
                : "✅ このまま確定する"
              : undefined
          }
          onPreview={() => {
            const targetId = savedOrderSummary.id;
            setSavedOrderSummary(null);
            void handleOpenPreview(targetId);
          }}
          onApprove={
            savedOrderSummary.status === "DRAFT"
              ? () => {
                  const targetId = savedOrderSummary.id;
                  setSavedOrderSummary(null);
                  void handleSubmitForApprovalAction(targetId);
                }
              : undefined
          }
          onContinue={() => setSavedOrderSummary(null)}
          onBackToList={() => {
            setSavedOrderSummary(null);
            setViewMode("LIST");
          }}
        />
      )}

      {showQuotePicker && (
        <QuotePickerModal
          onClose={() => setShowQuotePicker(false)}
          onPrefill={handlePrefillFromQuote}
        />
      )}

      {showCopyPicker && (
        <DocumentCopyPickerModal
          title="📋 過去の受注から作成"
          listPath="/api/sales-orders"
          sortBy="orderDate"
          documentLabel="受注"
          onClose={() => setShowCopyPicker(false)}
          onSelect={(id) => void handleCopyToNewForm(id)}
        />
      )}

      {showBulkShipmentModal && (
        <BulkShipmentPlanModal
          orderIds={selectedOrderIds}
          onClose={() => setShowBulkShipmentModal(false)}
          onSuccess={(msg) => {
            setMessage(msg);
            orderSelection.clear();
            void syncOrders({ ...filters, status: filterStatus });
          }}
        />
      )}

      <OrderPreview
        previewOrder={previewOrder}
        onClose={() => setPreviewOrder(null)}
      />
    </div>
  );
}
