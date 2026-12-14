import React, { useState } from "react";
import {
  PartnerMaster,
  ProductMaster,
  UserOption,
  UnitLookup,
  TaxCategoryLookup,
  AccountLookup,
  ProjectLookup,
  DepartmentMaster,
  OrderFormPayload,
  OrderRecord,
} from "../_types";
import { useOrderForm } from "../_hooks/useOrderForm";
import { OrderFormHeader } from "./OrderFormHeader";
import { DocumentCompletionControl } from "../../../_shared/ui/DocumentCompletionControl";
import { OrderCompanyAndTermsFields } from "./OrderCompanyAndTermsFields";
import { OrderBasicFields } from "./OrderBasicFields";
import { OrderItemsTable } from "./OrderItemsTable";
import { OrderAttachmentsSection } from "./OrderAttachmentsSection";
import { OrderStatusAndActions } from "./OrderStatusAndActions";
import { OrderShipmentProgress } from "./OrderShipmentProgress";
import { OrderMailModal } from "./OrderMailModal";
import type { ApplicantDepartmentOption } from "../../../types";
import { AdvanceTransactionField, type AdvanceDocumentSummary } from "../../../_shared/ui/AdvanceTransactionField";
import { useHasPermission } from "../../../_shared/app/use-page-permission";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";

interface OrderFormProps {
  editingId: string | null;
  orderId: string;
  partners: PartnerMaster[];
  products: ProductMaster[];
  userMaster: UserOption[];
  departments?: DepartmentMaster[];
  // 追加要望F: 申請部門選択用。上のdepartments(自社部門マスタ、貴社担当部門欄向け)とは別物。
  applicantDepartments?: ApplicantDepartmentOption[];
  applicantDepartmentSurrogateId?: string | null;
  setApplicantDepartmentSurrogateId?: (value: string) => void;
  units?: UnitLookup[];
  taxCategories?: TaxCategoryLookup[];
  accounts?: AccountLookup[];
  projects?: ProjectLookup[];
  onBackToList: () => void;
  onSubmit: (formData: OrderFormPayload) => void;
  isSubmitting: boolean;
  isSalesOrderWfEnabled: boolean;
  onSubmitForApproval: (id: string) => void;
  onRetryBackorder: (id: string) => void;
  onSubmitApprovedEdit: (formData: OrderFormPayload) => void;
  onGeneratePDF: (id: string) => void;
  fetchSpecialPrice: (
    partnerId: string,
    prodID: string,
    quantity: number,
  ) => Promise<number | null>;
  initialData?: Partial<OrderRecord> | null;
  // メール送信に失敗した理由(画面の error)。送信のモーダルの中に表示する
  mailError?: string;
  handleSingleMailSend?: (params: {
    orderId: string;
    recipientEmail: string;
  }) => Promise<boolean>;
  isMailSending?: boolean;
  // Item7残課題: 入力担当者欄の新規作成時の既定値(ログインユーザー)
  currentUserEmployeeNumber?: string;
  // TSK-020: 画面の権限。編集中は更新の権限、新規は登録の権限が無いと参照だけの表示にする(サーバーも 403 で止める)
  canCreate?: boolean;
  canUpdate?: boolean;
}

export function OrderForm({
  editingId,
  orderId,
  partners,
  products,
  userMaster,
  departments = [],
  applicantDepartments = [],
  applicantDepartmentSurrogateId = null,
  setApplicantDepartmentSurrogateId = () => {},
  units = [],
  taxCategories = [],
  accounts = [],
  projects = [],
  onBackToList,
  onSubmit,
  isSubmitting,
  isSalesOrderWfEnabled,
  onSubmitForApproval,
  onRetryBackorder,
  onSubmitApprovedEdit,
  onGeneratePDF,
  fetchSpecialPrice,
  initialData,
  handleSingleMailSend,
  mailError,
  isMailSending = false,
  currentUserEmployeeNumber,
  canCreate = true,
  canUpdate = true,
}: OrderFormProps) {
  const {
    orderTitle,
    setOrderTitle,
    partnerId,
    sourceQuoteId,
    orderDate,
    setOrderDate,
    status,
    hasPendingUpdateRequest,
    setStatus,
    salesPersonEmployeeNumber,
    salesPersonDepartment,
    setSalesPersonDepartment,
    inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber,
    memo,
    setMemo,
    projectId,
    setProjectId,
    companyName,
    setCompanyName,
    companyZip,
    setCompanyZip,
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
    deliveryDestinationId,
    setDeliveryDestinationId,
    deliveryDestinations,
    paymentTerms,
    setPaymentTerms,
    isPrepaid,
    prepaidAt,
    transactionType,
    setTransactionType,
    items,
    attachments,
    recipientEmail,
    setRecipientEmail,
    showMailModal,
    setShowMailModal,
    partnerContacts,
    selectedContactId,
    isEmailRestrictedToContacts,
    handleContactSelect,
    handleSalesPersonChange,
    handlePartnerChange,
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
    handleSingleMailSendAction,
  } = useOrderForm({
    editingId,
    orderId,
    partners,
    products,
    userMaster,
    departments,
    taxCategories,
    onSubmit,
    fetchSpecialPrice,
    initialData,
    handleSingleMailSend,
    currentUserEmployeeNumber,
  });

  const isLocked =
    isSalesOrderWfEnabled &&
    (status === "PENDING_APPROVAL" || status === "PENDING_DELETION");
  // TSK-020: 権限が無い時は参照だけの表示にする(入力欄を無効にし、保存・申請などのボタンを出さない)
  const isReadOnly = editingId ? !canUpdate : !canCreate;

  // REQ-030 手順6: 前受請求(作った直後は画面の値、それ以外は受注の詳細の値)
  const canCreateBilling = useHasPermission("sales_billing", "create");
  const [createdAdvanceBilling, setCreatedAdvanceBilling] = useState<AdvanceDocumentSummary | null>(null);
  const advanceBilling: AdvanceDocumentSummary | null = createdAdvanceBilling ?? initialData?.advanceBilling ?? null;
  const [isCreatingAdvanceBilling, setIsCreatingAdvanceBilling] = useState(false);
  const [advanceBillingMessage, setAdvanceBillingMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const handleCreateAdvanceBilling = async () => {
    if (!editingId) return;
    setIsCreatingAdvanceBilling(true);
    setAdvanceBillingMessage(null);
    try {
      const res = await apiFetch<{ id: string; message: string }>(`/api/sales-orders/${editingId}/advance-billing`, {
        method: "POST",
        defaultErrorMessage: "前受請求の作成に失敗しました",
      });
      setCreatedAdvanceBilling({
        id: res.id,
        status: "DRAFT",
        totalAmount: Number(initialData?.totalAmount ?? 0),
        reconciledAmount: 0,
        reconciliationStatus: "UNRECONCILED",
      });
      setAdvanceBillingMessage({ type: "success", text: `${res.message}。請求管理で承認・発行し、入金を記録してください` });
    } catch (err) {
      setAdvanceBillingMessage({ type: "error", text: err instanceof Error ? err.message : "前受請求の作成に失敗しました" });
    } finally {
      setIsCreatingAdvanceBilling(false);
    }
  };

  return (
    <form onSubmit={handleFormSubmit} className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-4">
        <OrderFormHeader
          editingId={editingId}
          orderId={orderId}
          status={status}
          isMailSending={isMailSending}
          onOpenMailModal={() => setShowMailModal(true)}
          onGeneratePDF={onGeneratePDF}
          canSendMail={canUpdate}
        />

        {/* 進捗確認(閲覧専用)に表示される完了/進行中の手動設定。この画面の更新権限がある場合のみ変更できる */}
        <DocumentCompletionControl
          stageKey="sales_order"
          documentId={editingId}
        />

        <fieldset disabled={isLocked || isReadOnly} className="space-y-4 min-w-0">
          <OrderCompanyAndTermsFields
            companyName={companyName}
            setCompanyName={setCompanyName}
            companyZip={companyZip}
            setCompanyZip={setCompanyZip}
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
            deliveryDestinationId={deliveryDestinationId}
            setDeliveryDestinationId={setDeliveryDestinationId}
            deliveryDestinations={deliveryDestinations}
            paymentTerms={paymentTerms}
            setPaymentTerms={setPaymentTerms}
          />

          <OrderBasicFields
            orderId={orderId}
            orderTitle={orderTitle}
            setOrderTitle={setOrderTitle}
            partnerId={partnerId}
            onPartnerChange={handlePartnerChange}
            partners={partners}
            sourceQuoteId={sourceQuoteId}
            orderDate={orderDate}
            setOrderDate={setOrderDate}
            salesPersonEmployeeNumber={salesPersonEmployeeNumber}
            onSalesPersonChange={handleSalesPersonChange}
            userMaster={userMaster}
            salesPersonDepartment={salesPersonDepartment}
            setSalesPersonDepartment={setSalesPersonDepartment}
            departments={departments}
            inputPersonEmployeeNumber={inputPersonEmployeeNumber}
            setInputPersonEmployeeNumber={setInputPersonEmployeeNumber}
            projectId={projectId}
            setProjectId={setProjectId}
            projects={projects}
          />

          <OrderItemsTable
            items={items}
            products={products}
            units={units}
            taxCategories={taxCategories}
            accounts={accounts}
            onItemTypeChange={handleItemTypeChange}
            onItemChange={handleItemChange}
            onAddItemRow={handleAddItemRow}
            onRemoveItemRow={handleRemoveItemRow}
            onMoveItemUp={handleMoveItemUp}
            onMoveItemDown={handleMoveItemDown}
            calcSubTotal={calcSubTotal}
            calcGrossSubTotal={calcGrossSubTotal}
            calcDiscountTotal={calcDiscountTotal}
            calcTax={calcTax}
            calcTaxBreakdown={calcTaxBreakdown}
            calcTotal={calcTotal}
          />

          <OrderAttachmentsSection
            orderId={orderId}
            attachments={attachments}
            onAddAttachmentRow={handleAddAttachmentRow}
            onRemoveAttachmentRow={handleRemoveAttachmentRow}
            onFileSelection={handleFileSelection}
            onFileNameChange={handleAttachmentFileNameChange}
            onExternalUrlChange={handleAttachmentExternalUrlChange}
          />

          <AdvanceTransactionField
            idPrefix="so"
            advanceLabel="前受"
            documentLabel="前受請求"
            settlementLabel="入金"
            transactionType={transactionType}
            onTransactionTypeChange={setTransactionType}
            settled={isPrepaid}
            settledAt={prepaidAt}
            advanceDocument={advanceBilling}
            // 保存済みの前受の受注だけ、前受請求を作れる(請求管理の登録の権限。サーバーでも確かめる)
            onCreateDocument={editingId && initialData?.transactionType === "ADVANCE" ? handleCreateAdvanceBilling : undefined}
            canCreateDocument={canCreateBilling}
            isCreatingDocument={isCreatingAdvanceBilling}
            documentHref="/sales/billing"
            disabled={isLocked}
          />
          {advanceBillingMessage && (
            <p className={`text-xs font-bold ${advanceBillingMessage.type === "error" ? "text-red-700" : "text-emerald-800"}`}>
              {advanceBillingMessage.text}
            </p>
          )}
        </fieldset>

        <OrderStatusAndActions
          memo={memo}
          setMemo={setMemo}
          status={status}
          setStatus={setStatus}
          hasPendingUpdateRequest={hasPendingUpdateRequest}
          isSalesOrderWfEnabled={isSalesOrderWfEnabled}
          isSubmitting={isSubmitting}
          editingId={editingId}
          isReadOnly={isReadOnly}
          applicantDepartments={applicantDepartments}
          applicantDepartmentSurrogateId={applicantDepartmentSurrogateId}
          setApplicantDepartmentSurrogateId={setApplicantDepartmentSurrogateId}
          onSubmitForApproval={() => onSubmitForApproval(orderId)}
          onSubmitApprovedEdit={() =>
            onSubmitApprovedEdit(buildCurrentPayload())
          }
          hasBackorder={items.some((i) => (i.backorderedQuantity || 0) > 0)}
          onRetryBackorder={() => onRetryBackorder(orderId)}
        />

        {editingId && status === "APPROVED" && (
          <OrderShipmentProgress
            orderId={orderId}
            outsideInventoryLines={items
              .filter((item) => item.inputType === "DIRECT")
              .map((item, idx) => ({ key: item.id ?? `direct-${idx}`, name: item.itemName || item.itemId, quantity: item.quantity }))}
          />
        )}
      </div>

      {showMailModal && (
        <OrderMailModal
          orderId={orderId}
          recipientEmail={recipientEmail}
          setRecipientEmail={setRecipientEmail}
          partnerContacts={partnerContacts}
          selectedContactId={selectedContactId}
          restrictToRegisteredContacts={isEmailRestrictedToContacts}
          onContactSelect={handleContactSelect}
          onClose={() => setShowMailModal(false)}
          onSend={handleSingleMailSendAction}
          isMailSending={isMailSending}
          error={mailError}
        />
      )}
    </form>
  );
}
