"use client";

import { useDiscardGuard } from "../../_shared/ui/DiscardGuard";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { Button } from "../../_shared/ui/Button";
import { usePermissionContext } from "../../_shared/app/permission-context";
import { usePurchaseOrderOperations } from "./_hooks/usePurchaseOrderOperations";
import { PurchaseOrderForm } from "./_components/PurchaseOrderForm";
import { PurchaseOrderTable } from "./_components/PurchaseOrderTable";
import { PurchaseOrderPreview } from "./_components/PurchaseOrderPreview";
import { SavedSummaryModal } from "../../_shared/ui/SavedSummaryModal";
import { PurchaseRequisitionPickerModal } from "./_components/PurchaseRequisitionPickerModal";
import { SalesOrderShortagePickerModal } from "./_components/SalesOrderShortagePickerModal";
import { PurchaseOrderReorderPickerModal } from "./_components/PurchaseOrderReorderPickerModal";
import { OrderReorderSuggestionPickerModal } from "./_components/OrderReorderSuggestionPickerModal";
import { PurchaseOrderMailModal } from "./_components/PurchaseOrderMailModal";
import { PurchaseOrderSearchForm } from "./_components/PurchaseOrderSearchForm";
import { useDeepLinkId } from "../../_shared/hooks/use-deep-link-id";
import { PurchaseOrderRecord } from "./_types";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import { MasterLoadErrorNotice } from "../../_shared/ui/MasterLoadErrorNotice";
import { StatusTabs } from "../../_shared/ui/StatusTabs";
import { Pagination } from "../../_shared/ui/Pagination";
import { SelectionBar } from "../../_shared/ui/SelectionBar";

export default function PurchaseOrdersPage() {
  const {
    canCreate,
    canRead,
    canUpdate,
    canDelete,
    isPurchaseOrderWfEnabled,
    // 申請部門選択用(購買申請・見積と同じ。所属部門の一覧)
    departments: applicantDepartments = [],
    loading: permsLoading,
  } = usePagePermissions();
  const { user: currentUser } = usePermissionContext();

  const {
    orders,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
    allItems,
    projects,
    suppliers,
    userMaster,
    units,
    taxCategories,
    accounts,
    filterStatus,
    setFilterStatus,
    searchFilters,
    setSearchFilters,
    handleClearSearchFilters,
    viewMode,
    setViewMode,
    editingId,
    editingStatus,
    hasPendingUpdateRequest,
    title,
    setTitle,
    partnerId,
    onSupplierMasterSelect,
    requestId,
    orderDate,
    setOrderDate,
    memo,
    setMemo,
    items,
    addItemRow,
    updateItemRow,
    onItemTypeChange,
    onItemMasterSelect,
    onItemQuantityChange,
    removeItemRow,
    moveItemUp,
    moveItemDown,
    projectId,
    setProjectId,
    isDirectShipment,
    setIsDirectShipment,
    directSalesOrderId,
    purchasePersonEmployeeNumber,
    setPurchasePersonEmployeeNumber,
    inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber,
    companyName,
    setCompanyName,
    companyDepartment,
    setCompanyDepartment,
    companyAddress,
    setCompanyAddress,
    companyTel,
    setCompanyTel,
    companyFax,
    setCompanyFax,
    deliveryDate,
    setDeliveryDate,
    deliveryPlace,
    setDeliveryPlace,
    deliveryPlaceAddress,
    setDeliveryPlaceAddress,
    deliveryLocationId,
    setDeliveryLocationId,
    deliveryWarehouseId,
    setDeliveryWarehouseId,
    businessLocations,
    warehouses,
    paymentTerms,
    setPaymentTerms,
    isPaid,
    setIsPaid,
    paidAt,
    setPaidAt,
    transactionType,
    setTransactionType,
    savedTransactionType,
    advancePayment,
    setAdvancePayment,
    attachments,
    handleAddAttachmentRow,
    handleRemoveAttachmentRow,
    handleFileSelection,
    handleAttachmentFileNameChange,
    handleAttachmentExternalUrlChange,
    totalAmount,
    taxAmount,
    calcSubTotal,
    calcGrossSubTotal,
    calcDiscountTotal,
    calcTax,
    calcTaxBreakdown,
    calcTotal,
    isApprovedEdit,
    isLocked,
    message,
    error,
    isSubmitting,
    isMailSending,
    selectedOrderIds,
    orderSelection,
    orderSelectAll,
    showRequisitionPicker,
    setShowRequisitionPicker,
    showSalesOrderShortagePicker,
    setShowSalesOrderShortagePicker,
    showOrderReorderPicker,
    setShowOrderReorderPicker,
    showReorderSuggestionPicker,
    setShowReorderSuggestionPicker,
    handlePrefillFromRequisition,
    mailModalOrderId,
    setMailModalOrderId,
    recipientEmail,
    setRecipientEmail,
    supplierContacts,
    selectedContactId,
    handleContactSelect,
    isEmailRestrictedToContacts,
    handleClearForm,
    handleSelectEdit,
    applicantDepartmentSurrogateId,
    setApplicantDepartmentSurrogateId,
    previewOrder,
    setPreviewOrder,
    handleOpenPreview,
    savedSummary,
    setSavedSummary,
    handleCopyToNewForm,
    handleSubmit,
    handleSaveDeliveryDatesOnly,
    deliveryDateReflection,
    setDeliveryDateReflection,
    handleSubmitForApproval,
    handleDeleteLink,
    handleDownloadCsv,
    handleImportCsv,
    handleGeneratePdf,
    handleOpenMailModal,
    handleSendSingleMail,
    handleBulkMailSend,
    masterLoadFailures,
  } = usePurchaseOrderOperations({
    canRead,
    isPurchaseOrderWfEnabled,
    currentUserEmployeeNumber: currentUser?.employeeNumber,
    applicantDepartments,
  });

  // 進捗確認など他画面からの`?editId=xxx`で該当の発注を開く(handleSelectEdit内でGET-by-idして取得する)
  useDeepLinkId(
    "editId",
    (id) => handleSelectEdit({ id } as PurchaseOrderRecord),
    !permsLoading && canRead,
  );

  const guard = useDiscardGuard(`${viewMode}-${editingId}`);

  if (permsLoading) {
    return <LoadingGate />;
  }

  if (!canRead) {
    return (
      <AccessDeniedInline
        title="🔒 この画面を閲覧する権限がありません"
        description="管理者にお問い合わせください。"
      />
    );
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="🛒 発注管理"
        description="仕入先への発注データを作成し、承認フローへ申請します。"
        actions={
          <>
            <button
              type="button"
              onClick={handleDownloadCsv}
              disabled={isSubmitting}
              className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm disabled:bg-slate-100 disabled:text-slate-500 disabled:opacity-60"
            >
              📥 CSVダウンロード
            </button>
            {viewMode === "FORM" && (
              <button
                type="button"
                onClick={async () => {
                  if (!(await guard.confirmDiscard())) return;
                  handleClearForm();
                  setViewMode("LIST");
                }}
                className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm"
              >
                ↩ 一覧画面へ戻る
              </button>
            )}
          </>
        }
      />

      <MessageBanner message={message} error={error} />
      <MasterLoadErrorNotice failures={masterLoadFailures} />

      {viewMode === "LIST" ? (
        <div className="space-y-6">
          <PurchaseOrderSearchForm
            suppliers={suppliers}
            userMaster={userMaster}
            filters={searchFilters}
            setFilters={setSearchFilters}
            onClear={handleClearSearchFilters}
          />

          <div className="flex flex-col gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold text-slate-800 w-16 shrink-0">
                状態
              </span>
              <div className="min-w-96 shrink-0">
                <StatusTabs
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
              </div>
            </div>

            <div className="flex justify-between items-center gap-4">
              <span className="text-xs font-bold text-slate-700 bg-slate-200/60 px-2.5 py-1 rounded-full">
                📊 該当件数:{" "}
                <span className="text-sm font-black text-indigo-600">
                  {orders.length}
                </span>{" "}
                件
              </span>
              <div className="flex items-center gap-2 flex-wrap justify-end">
                <button
                  type="button"
                  onClick={() =>
                    document
                      .getElementById("purchase-order-csv-import-input")
                      ?.click()
                  }
                  disabled={!canCreate || isSubmitting}
                  title={
                    isPurchaseOrderWfEnabled
                      ? "承認機能が有効なため、CSV は下書きで取り込みます。取り込んだ後に画面から承認を申請してください"
                      : undefined
                  }
                  className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50"
                >
                  📤 CSVインポート
                </button>
                {isPurchaseOrderWfEnabled && (
                  <span className="text-xs text-slate-600">
                    承認機能が有効なため、CSV は下書きで取り込みます。取り込んだ後に画面から承認を申請してください
                  </span>
                )}
                <input
                  id="purchase-order-csv-import-input"
                  type="file"
                  accept=".csv"
                  className="hidden"
                  disabled={!canCreate || isSubmitting}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleImportCsv(file);
                    e.target.value = "";
                  }}
                />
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
                  size="sm"
                  onClick={handleBulkMailSend}
                  disabled={!canUpdate || selectedOrderIds.length === 0 || isMailSending}
                >
                  {isMailSending
                    ? "SMTP送信中..."
                    : `選択したデータをメール一括送信 (${selectedOrderIds.length}件) 🚀`}
                </Button>
                <button
                  type="button"
                  onClick={() => setShowRequisitionPicker(true)}
                  disabled={!canCreate}
                  className={`text-xs px-3 py-1.5 rounded font-bold transition-colors shadow-sm border ${canCreate ? "bg-white border-indigo-300 text-indigo-700 hover:bg-indigo-50" : "bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed opacity-60"}`}
                >
                  📝 購買申請から発注を作成
                </button>
                <button
                  type="button"
                  onClick={() => setShowSalesOrderShortagePicker(true)}
                  disabled={!canCreate || isPurchaseOrderWfEnabled}
                  title={
                    isPurchaseOrderWfEnabled
                      ? "承認機能有効時は「購買申請から発注を作成」より起票してください"
                      : undefined
                  }
                  className={`text-xs px-3 py-1.5 rounded font-bold transition-colors shadow-sm border ${
                    canCreate && !isPurchaseOrderWfEnabled
                      ? "bg-white border-amber-300 text-amber-700 hover:bg-amber-50"
                      : "bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed opacity-60"
                  }`}
                >
                  🚨 受注から発注を作成
                </button>
                <button
                  type="button"
                  onClick={() => setShowOrderReorderPicker(true)}
                  disabled={!canCreate || isPurchaseOrderWfEnabled}
                  title={
                    isPurchaseOrderWfEnabled
                      ? "承認機能有効時は「購買申請から発注を作成」より起票してください"
                      : undefined
                  }
                  className={`text-xs px-3 py-1.5 rounded font-bold transition-colors shadow-sm border ${
                    canCreate && !isPurchaseOrderWfEnabled
                      ? "bg-white border-amber-300 text-amber-700 hover:bg-amber-50"
                      : "bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed opacity-60"
                  }`}
                >
                  🔁 過去の発注から再発注を作成
                </button>
                <button
                  type="button"
                  onClick={() => setShowReorderSuggestionPicker(true)}
                  disabled={!canCreate || isPurchaseOrderWfEnabled}
                  title={
                    isPurchaseOrderWfEnabled
                      ? "承認機能有効時は「購買申請から発注を作成」より起票してください"
                      : undefined
                  }
                  className={`text-xs px-3 py-1.5 rounded font-bold transition-colors shadow-sm border ${
                    canCreate && !isPurchaseOrderWfEnabled
                      ? "bg-white border-amber-300 text-amber-700 hover:bg-amber-50"
                      : "bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed opacity-60"
                  }`}
                >
                  📉 発注点/安全在庫から発注を作成
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleClearForm();
                    setViewMode("FORM");
                  }}
                  disabled={!canCreate || isPurchaseOrderWfEnabled}
                  title={
                    isPurchaseOrderWfEnabled
                      ? "承認機能有効時は「購買申請から発注を作成」より起票してください"
                      : undefined
                  }
                  className={`text-xs px-3 py-1.5 rounded font-bold transition-colors shadow-sm ${
                    canCreate && !isPurchaseOrderWfEnabled
                      ? "bg-indigo-600 text-white cursor-pointer hover:bg-indigo-700"
                      : "bg-slate-300 text-slate-500 cursor-not-allowed"
                  }`}
                >
                  ➕ 発注を新規登録・申請する
                </button>
              </div>
            </div>
          </div>

          <PurchaseOrderTable
            approvalEnabled={isPurchaseOrderWfEnabled}
            orders={orders}
            partners={suppliers}
            selectedOrderIds={selectedOrderIds}
            onSelectToggle={(id) => {
              const order = orders.find((o) => o.id === id);
              if (order) orderSelection.toggle(order);
            }}
            onTogglePage={() => orderSelection.togglePage(orders)}
            pageAllSelected={orderSelection.isPageAllSelected(orders)}
            pageIndeterminate={orderSelection.isPageIndeterminate(orders)}
            canUpdate={canUpdate}
            canDelete={canDelete}
            isSubmitting={isSubmitting}
            onSelectEdit={handleSelectEdit}
            onDeleteLink={handleDeleteLink}
            onCopy={handleCopyToNewForm}
            onPreview={handleOpenPreview}
            userMaster={userMaster}
            canCopy={canCreate && !isPurchaseOrderWfEnabled}
            sortBy={sortBy}
            sortDirection={sortDirection}
            sortKeys={sortKeys}
            onSortChange={setSort}
          />
          <PurchaseOrderPreview
            order={previewOrder}
            suppliers={suppliers}
            allItems={allItems}
            onClose={() => setPreviewOrder(null)}
          />
          {/* BUG-032: 一覧は常にページ分割する(PERF-12: 会社設定による切り替えは廃止) */}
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
          <PurchaseOrderForm
            editingId={editingId}
            editingStatus={editingStatus}
            hasPendingUpdateRequest={hasPendingUpdateRequest}
            title={title}
            setTitle={setTitle}
            partnerId={partnerId}
            onSupplierMasterSelect={onSupplierMasterSelect}
            suppliers={suppliers}
            requestId={requestId}
            orderDate={orderDate}
            setOrderDate={setOrderDate}
            memo={memo}
            setMemo={setMemo}
            items={items}
            addItemRow={addItemRow}
            updateItemRow={updateItemRow}
            onItemTypeChange={onItemTypeChange}
            onItemMasterSelect={onItemMasterSelect}
            onItemQuantityChange={onItemQuantityChange}
            removeItemRow={removeItemRow}
            moveItemUp={moveItemUp}
            moveItemDown={moveItemDown}
            projectId={projectId}
            setProjectId={setProjectId}
            isDirectShipment={isDirectShipment}
            setIsDirectShipment={setIsDirectShipment}
            directSalesOrderId={directSalesOrderId}
            purchasePersonEmployeeNumber={purchasePersonEmployeeNumber}
            setPurchasePersonEmployeeNumber={setPurchasePersonEmployeeNumber}
            inputPersonEmployeeNumber={inputPersonEmployeeNumber}
            setInputPersonEmployeeNumber={setInputPersonEmployeeNumber}
            companyName={companyName}
            setCompanyName={setCompanyName}
            companyDepartment={companyDepartment}
            setCompanyDepartment={setCompanyDepartment}
            companyAddress={companyAddress}
            setCompanyAddress={setCompanyAddress}
            companyTel={companyTel}
            setCompanyTel={setCompanyTel}
            companyFax={companyFax}
            setCompanyFax={setCompanyFax}
            deliveryDate={deliveryDate}
            setDeliveryDate={setDeliveryDate}
            deliveryPlace={deliveryPlace}
            setDeliveryPlace={setDeliveryPlace}
            deliveryPlaceAddress={deliveryPlaceAddress}
            setDeliveryPlaceAddress={setDeliveryPlaceAddress}
            deliveryLocationId={deliveryLocationId}
            setDeliveryLocationId={setDeliveryLocationId}
            deliveryWarehouseId={deliveryWarehouseId}
            setDeliveryWarehouseId={setDeliveryWarehouseId}
            businessLocations={businessLocations}
            warehouses={warehouses}
            paymentTerms={paymentTerms}
            setPaymentTerms={setPaymentTerms}
            isPaid={isPaid}
            setIsPaid={setIsPaid}
            paidAt={paidAt}
            setPaidAt={setPaidAt}
            transactionType={transactionType}
            setTransactionType={setTransactionType}
            savedTransactionType={savedTransactionType}
            advancePayment={advancePayment}
            setAdvancePayment={setAdvancePayment}
            userMaster={userMaster}
            units={units}
            taxCategories={taxCategories}
            accounts={accounts}
            attachments={attachments}
            onAddAttachmentRow={handleAddAttachmentRow}
            onRemoveAttachmentRow={handleRemoveAttachmentRow}
            onFileSelection={handleFileSelection}
            onAttachmentFileNameChange={handleAttachmentFileNameChange}
            onAttachmentExternalUrlChange={handleAttachmentExternalUrlChange}
            totalAmount={totalAmount}
            taxAmount={taxAmount}
            calcSubTotal={calcSubTotal}
            calcGrossSubTotal={calcGrossSubTotal}
            calcDiscountTotal={calcDiscountTotal}
            calcTax={calcTax}
            calcTaxBreakdown={calcTaxBreakdown}
            calcTotal={calcTotal}
            allItems={allItems}
            projects={projects}
            isPurchaseOrderWfEnabled={isPurchaseOrderWfEnabled}
            isApprovedEdit={isApprovedEdit}
            isLocked={isLocked}
            isReadOnly={editingId ? !canUpdate : !canCreate}
            canUpdate={canUpdate}
            isSubmitting={isSubmitting}
            onSubmit={handleSubmit}
            onSubmitForApproval={handleSubmitForApproval}
            applicantDepartments={applicantDepartments}
            applicantDepartmentSurrogateId={applicantDepartmentSurrogateId}
            setApplicantDepartmentSurrogateId={setApplicantDepartmentSurrogateId}
            deliveryDateReflection={deliveryDateReflection}
            setDeliveryDateReflection={setDeliveryDateReflection}
            onSaveDeliveryDatesOnly={() => void handleSaveDeliveryDatesOnly()}
            onGeneratePdf={handleGeneratePdf}
            onOpenMailModal={handleOpenMailModal}
            onCancel={async () => {
              if (!(await guard.confirmDiscard())) return;
              handleClearForm();
              setViewMode("LIST");
            }}
          />
        </div>
      )}

      {showRequisitionPicker && (
        <PurchaseRequisitionPickerModal
          onClose={() => setShowRequisitionPicker(false)}
          onPrefill={handlePrefillFromRequisition}
        />
      )}

      {showSalesOrderShortagePicker && (
        <SalesOrderShortagePickerModal
          onClose={() => setShowSalesOrderShortagePicker(false)}
          onPrefill={handlePrefillFromRequisition}
        />
      )}

      {showOrderReorderPicker && (
        <PurchaseOrderReorderPickerModal
          onClose={() => setShowOrderReorderPicker(false)}
          onPrefill={handlePrefillFromRequisition}
        />
      )}

      {showReorderSuggestionPicker && (
        <OrderReorderSuggestionPickerModal
          onClose={() => setShowReorderSuggestionPicker(false)}
          onPrefill={handlePrefillFromRequisition}
        />
      )}

      {mailModalOrderId && (
        <PurchaseOrderMailModal
          orderId={mailModalOrderId}
          recipientEmail={recipientEmail}
          setRecipientEmail={setRecipientEmail}
          supplierContacts={supplierContacts}
          selectedContactId={selectedContactId}
          restrictToRegisteredContacts={isEmailRestrictedToContacts}
          onContactSelect={handleContactSelect}
          onClose={() => setMailModalOrderId(null)}
          onSend={handleSendSingleMail}
          isMailSending={isMailSending}
          error={error}
        />
      )}
      {/* REQ-008: 保存した後の確認(仕入の画面と同じ) */}
      {savedSummary && (
        <SavedSummaryModal
          title="発注を保存しました"
          codeLabel="発注番号"
          partnerLabel="仕入先名"
          summary={savedSummary}
          previewLabel="👁️ 保存した発注を内容確認で見る"
          // 下書きのときだけ承認申請/確定のボタンを出す(承認・確定済みは申請できないため)
          approveLabel={
            savedSummary.status === "DRAFT"
              ? isPurchaseOrderWfEnabled
                ? "🚀 このまま承認を申請する"
                : "✅ このまま確定する"
              : undefined
          }
          onPreview={() => {
            const targetId = savedSummary.id;
            setSavedSummary(null);
            void handleOpenPreview({ id: targetId } as PurchaseOrderRecord);
          }}
          onApprove={
            savedSummary.status === "DRAFT"
              ? () => {
                  setSavedSummary(null);
                  void handleSubmitForApproval();
                }
              : undefined
          }
          onContinue={() => setSavedSummary(null)}
          onBackToList={() => {
            setSavedSummary(null);
            handleClearForm();
            setViewMode("LIST");
          }}
        />
      )}
    </div>
  );
}
