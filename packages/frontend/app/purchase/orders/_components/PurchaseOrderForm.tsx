"use client";

import { useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";

import { FormField, formFieldInputClass } from "../../../_shared/ui/FormField";
import { Button } from "../../../_shared/ui/Button";
import { ApplicantDepartmentSelect } from "../../../_shared/ui/ApplicantDepartmentSelect";
import { PurchaseOrderItemsTable } from "./PurchaseOrderItemsTable";
import { PurchaseOrderDeliveryDateReflection } from "./PurchaseOrderDeliveryDateReflection";
import { PurchaseOrderAttachmentsSection } from "./PurchaseOrderAttachmentsSection";
import { PurchaseOrderReceiptProgress } from "./PurchaseOrderReceiptProgress";
import { PurchaseOrderFormHeader } from "./PurchaseOrderFormHeader";
import { DocumentCompletionControl } from "../../../_shared/ui/DocumentCompletionControl";
import {
  PurchaseOrderItemRecord,
  PurchaseOrderAttachment,
  ItemMaster,
  ProjectLookup,
  PartnerLookup,
  UserOption,
  UnitLookup,
  TaxCategoryLookup,
  AccountLookup,
  BusinessLocationLookup,
  WarehouseLookup,
  DeliveryDateReflection,
} from "../_types";
import type { ApplicantDepartmentOption } from "../../../types";
import { selectablePartners } from "../../../_shared/partner-options";
import { AdvanceTransactionField, type AdvanceDocumentSummary } from "../../../_shared/ui/AdvanceTransactionField";
import { useHasPermission } from "../../../_shared/app/use-page-permission";

interface PurchaseOrderFormProps {
  editingId: string | null;
  editingStatus: string | null;
  // BUG-158: 承認待ちの変更申請があるか
  hasPendingUpdateRequest?: boolean;
  title: string;
  setTitle: (v: string) => void;
  partnerId: string;
  onSupplierMasterSelect: (partnerId: string) => void;
  suppliers: PartnerLookup[];
  requestId: string | null;
  orderDate: string;
  setOrderDate: (v: string) => void;
  memo: string;
  setMemo: (v: string) => void;
  items: PurchaseOrderItemRecord[];
  addItemRow: () => void;
  updateItemRow: (
    index: number,
    patch: Partial<PurchaseOrderItemRecord>,
  ) => void;
  onItemTypeChange: (index: number, type: "MASTER" | "DIRECT") => void;
  onItemMasterSelect: (index: number, itemId: string) => void;
  onItemQuantityChange: (index: number, quantity: number) => void;
  removeItemRow: (index: number) => void;
  moveItemUp: (index: number) => void;
  moveItemDown: (index: number) => void;
  projectId: string;
  setProjectId: (v: string) => void;
  // REQ-005: 直送の指定(受注から作成した時だけ設定される。外すことはできる)
  isDirectShipment?: boolean;
  setIsDirectShipment?: (v: boolean) => void;
  directSalesOrderId?: string | null;
  purchasePersonEmployeeNumber: string;
  setPurchasePersonEmployeeNumber: (v: string) => void;
  inputPersonEmployeeNumber: string;
  setInputPersonEmployeeNumber: (v: string) => void;
  companyName: string;
  setCompanyName: (v: string) => void;
  companyDepartment: string;
  setCompanyDepartment: (v: string) => void;
  companyAddress: string;
  setCompanyAddress: (v: string) => void;
  companyTel: string;
  setCompanyTel: (v: string) => void;
  companyFax: string;
  setCompanyFax: (v: string) => void;
  deliveryDate: string;
  setDeliveryDate: (v: string) => void;
  deliveryPlace: string;
  setDeliveryPlace: (v: string) => void;
  // REQ-009: 納品場所の所在地
  deliveryPlaceAddress: string;
  setDeliveryPlaceAddress: (v: string) => void;
  deliveryLocationId: string;
  setDeliveryLocationId: (v: string) => void;
  deliveryWarehouseId: string;
  setDeliveryWarehouseId: (v: string) => void;
  businessLocations: BusinessLocationLookup[];
  warehouses: WarehouseLookup[];
  paymentTerms: string;
  setPaymentTerms: (v: string) => void;
  isPaid: boolean;
  // REQ-030 手順7: 前払済は前払の支払の支払消込で自動で付くため、画面では変えない(渡されても使わない)
  setIsPaid?: (v: boolean) => void;
  paidAt: string;
  setPaidAt?: (v: string) => void;
  transactionType: "NORMAL" | "ADVANCE";
  setTransactionType: (v: "NORMAL" | "ADVANCE") => void;
  // REQ-030 手順6: 保存済みの取引区分と前払の支払
  savedTransactionType?: "NORMAL" | "ADVANCE" | null;
  advancePayment?: AdvanceDocumentSummary | null;
  setAdvancePayment?: (v: AdvanceDocumentSummary | null) => void;
  userMaster: UserOption[];
  units: UnitLookup[];
  taxCategories: TaxCategoryLookup[];
  accounts?: AccountLookup[];
  attachments: PurchaseOrderAttachment[];
  onAddAttachmentRow: (storageType: "R2" | "GOOGLE_DRIVE") => void;
  onRemoveAttachmentRow: (index: number, fileName: string) => void;
  onFileSelection: (
    index: number,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => void;
  onAttachmentFileNameChange: (index: number, value: string) => void;
  onAttachmentExternalUrlChange: (index: number, value: string) => void;
  totalAmount: number;
  taxAmount: number;
  calcSubTotal: () => number;
  calcGrossSubTotal: () => number;
  calcDiscountTotal: () => number;
  calcTax: () => number;
  calcTaxBreakdown: () => {
    rate10: { excl: number; tax: number };
    rate8: { excl: number; tax: number };
    rate0: { excl: number; tax: number };
  };
  calcTotal: () => number;
  allItems: ItemMaster[];
  projects: ProjectLookup[];
  isPurchaseOrderWfEnabled: boolean;
  isApprovedEdit: boolean;
  isLocked: boolean;
  // TSK-020: 画面の権限が無い時は参照だけの表示にする(編集中は更新、新規は登録の権限。サーバーも 403 で止める)
  isReadOnly?: boolean;
  // TSK-020: メール送信・直送完了は更新の権限で確かめる(サーバーと同じ)
  canUpdate?: boolean;
  isSubmitting: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onSubmitForApproval: () => void;
  // 申請部門(複数部門所属時の承認ルート用)。承認を申請するボタンと同じ条件で表示する
  applicantDepartments?: ApplicantDepartmentOption[];
  applicantDepartmentSurrogateId?: string | null;
  setApplicantDepartmentSurrogateId?: (value: string) => void;
  // 新規要望(2026-10-18): 回答納期の受注への反映方法と、納期のみ保存(承認済みでも変更申請不要)
  deliveryDateReflection: DeliveryDateReflection;
  setDeliveryDateReflection: (value: DeliveryDateReflection) => void;
  onSaveDeliveryDatesOnly: () => void;
  onGeneratePdf: () => void;
  onOpenMailModal: (orderId: string) => void;
  onCancel: () => void;
}

export function PurchaseOrderForm({
  editingId,
  editingStatus,
  hasPendingUpdateRequest = false,
  title,
  setTitle,
  partnerId,
  onSupplierMasterSelect,
  suppliers,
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
  isDirectShipment = false,
  setIsDirectShipment,
  directSalesOrderId = null,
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
  businessLocations = [],
  warehouses = [],
  paymentTerms,
  setPaymentTerms,
  isPaid,
  paidAt,
  transactionType,
  setTransactionType,
  savedTransactionType = null,
  advancePayment = null,
  setAdvancePayment,
  userMaster,
  units,
  taxCategories,
  accounts = [],
  attachments,
  onAddAttachmentRow,
  onRemoveAttachmentRow,
  onFileSelection,
  onAttachmentFileNameChange,
  onAttachmentExternalUrlChange,
  totalAmount,
  taxAmount,
  calcSubTotal,
  calcGrossSubTotal,
  calcDiscountTotal,
  calcTax,
  calcTaxBreakdown,
  calcTotal,
  allItems,
  projects,
  isPurchaseOrderWfEnabled,
  isApprovedEdit,
  isLocked: isLockedByApproval,
  isReadOnly = false,
  canUpdate = true,
  isSubmitting,
  onSubmit,
  onSubmitForApproval,
  applicantDepartments = [],
  applicantDepartmentSurrogateId = null,
  setApplicantDepartmentSurrogateId = () => {},
  deliveryDateReflection,
  setDeliveryDateReflection,
  onSaveDeliveryDatesOnly,
  onGeneratePdf,
  onOpenMailModal,
  onCancel,
}: PurchaseOrderFormProps) {
  // 承認処理中のロックと、権限が無い時の参照だけの表示を、入力欄・ボタンでは同じに扱う
  const isLocked = isLockedByApproval || isReadOnly;

  // REQ-030 手順6: 前払の支払を作る(支払管理の登録の権限)
  const canCreatePayment = useHasPermission("purchase_payment", "create");
  const [isCreatingAdvancePayment, setIsCreatingAdvancePayment] = useState(false);
  const [advancePaymentMessage, setAdvancePaymentMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const handleCreateAdvancePayment = async () => {
    if (!editingId) return;
    setIsCreatingAdvancePayment(true);
    setAdvancePaymentMessage(null);
    try {
      const res = await apiFetch<{ id: string; message: string }>(`/api/purchase-orders/${editingId}/advance-payment`, {
        method: "POST",
        defaultErrorMessage: "前払の支払の作成に失敗しました",
      });
      setAdvancePayment?.({ id: res.id, status: "DRAFT", totalAmount: calcTotal(), reconciledAmount: 0, reconciliationStatus: "UNRECONCILED" });
      setAdvancePaymentMessage({ type: "success", text: `${res.message}。支払管理で支払を記録してください` });
    } catch (err) {
      setAdvancePaymentMessage({ type: "error", text: err instanceof Error ? err.message : "前払の支払の作成に失敗しました" });
    } finally {
      setIsCreatingAdvancePayment(false);
    }
  };
  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-4">
        <PurchaseOrderFormHeader
          editingId={editingId}
          editingStatus={editingStatus}
          hasPendingUpdateRequest={hasPendingUpdateRequest}
          isSubmitting={isSubmitting}
          onGeneratePdf={onGeneratePdf}
          onOpenMailModal={onOpenMailModal}
          approvalEnabled={isPurchaseOrderWfEnabled}
          canSendMail={canUpdate}
        />

        {/* 進捗確認(閲覧専用)に表示される完了/進行中の手動設定。この画面の更新権限がある場合のみ変更できる */}
        <DocumentCompletionControl
          stageKey="purchase_order"
          documentId={editingId}
        />

        {requestId && (
          <div className="text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
            📝 購買申請 <span className="font-mono font-bold">{requestId}</span>{" "}
            から作成された発注です。
          </div>
        )}

        {isLockedByApproval && (
          <div className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            承認処理中のため、この発注は編集できません。承認完了後に再度お試しください。
          </div>
        )}

        {isReadOnly && !isLockedByApproval && (
          <div className="text-xs font-bold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            {editingId ? "発注を変更する権限が無いため、参照だけの表示です。" : "発注を登録する権限がありません。"}
          </div>
        )}

        {isApprovedEdit && !isLocked && (
          <div className="text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
            承認済みの発注です。内容を変更すると「変更申請」として申請され、承認されるまで現在の内容がそのまま有効です(添付ファイルの変更はこの申請には反映されません)。
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <FormField label="件名" required>
            <input
              className={formFieldInputClass}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={isLocked}
              required
            />
          </FormField>

          <FormField label="発注日" required>
            <input
              type="date"
              className={formFieldInputClass}
              value={orderDate}
              onChange={(e) => setOrderDate(e.target.value)}
              disabled={isLocked}
              required
            />
          </FormField>

          <FormField label="仕入先" required>
            <select
              required
              className={`${formFieldInputClass} cursor-pointer`}
              value={partnerId}
              onChange={(e) => onSupplierMasterSelect(e.target.value)}
              disabled={isLocked}
            >
              <option value="" disabled>
                -- 仕入先を選択 --
              </option>
              {/* BUG-063: 取引停止の仕入先は選択肢に出さない(既に選ばれている伝票では表示を残す) */}
              {selectablePartners(suppliers, partnerId).map((s) => (
                  <option key={s.id} value={s.id}>
                    [{s.id}] {s.name}
                  </option>
                ))}
            </select>
          </FormField>

          <FormField label="プロジェクト">
            <select
              className={`${formFieldInputClass} cursor-pointer`}
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              disabled={isLocked}
            >
              <option value="">-- プロジェクト選択 --</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id}: {p.name}
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="発注担当者">
            <select
              className={`${formFieldInputClass} cursor-pointer`}
              value={purchasePersonEmployeeNumber}
              onChange={(e) => setPurchasePersonEmployeeNumber(e.target.value)}
              disabled={isLocked}
            >
              <option value="">-- 担当者を選択 --</option>
              {userMaster.map((user) => (
                <option key={user.id} value={user.employeeNumber}>
                  {user.name} ({user.employeeNumber})
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="入力者" hint="実際にこの伝票を入力した担当者">
            <select
              className={`${formFieldInputClass} cursor-pointer`}
              value={inputPersonEmployeeNumber}
              onChange={(e) => setInputPersonEmployeeNumber(e.target.value)}
              disabled={isLocked}
            >
              <option value="">-- 担当者を選択 --</option>
              {userMaster.map((user) => (
                <option key={user.id} value={user.employeeNumber}>
                  {user.name} ({user.employeeNumber})
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="発注書印字納期">
            <input
              className={formFieldInputClass}
              placeholder="例: 2026-11-10(日付なら明細の希望納期にも入ります)/ 発注確定後、約2週間"
              value={deliveryDate}
              onChange={(e) => setDeliveryDate(e.target.value)}
              disabled={isLocked}
            />
          </FormField>

          {directSalesOrderId && (
            <FormField label="直送" hint="仕入先から得意先へ直接納品する発注">
              <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDirectShipment}
                  onChange={(e) => setIsDirectShipment?.(e.target.checked)}
                  disabled={isLocked}
                  className="cursor-pointer"
                />
                受注[{directSalesOrderId}]の得意先へ直送する
              </label>
            </FormField>
          )}

          {/* REQ-009: 納品場所を名称と所在地に分けた(発注書には2行で印字する) */}
          <FormField label="納品場所名">
            <input
              className={formFieldInputClass}
              value={deliveryPlace}
              onChange={(e) => setDeliveryPlace(e.target.value)}
              disabled={isLocked}
              placeholder="下の拠点/倉庫選択、または直接入力"
            />
          </FormField>

          <FormField label="納品場所の所在地">
            <input
              className={formFieldInputClass}
              value={deliveryPlaceAddress}
              onChange={(e) => setDeliveryPlaceAddress(e.target.value)}
              disabled={isLocked}
              placeholder="拠点/倉庫を選ぶと住所が入ります(直接入力もできます)"
            />
          </FormField>

          <FormField label="納品場所(拠点から選択)">
            <select
              className={`${formFieldInputClass} cursor-pointer`}
              value={deliveryLocationId}
              onChange={(e) => {
                const selectedId = e.target.value;
                setDeliveryLocationId(selectedId);
                if (selectedId) {
                  setDeliveryWarehouseId("");
                  const selected = businessLocations.find((l) => l.id === selectedId);
                  if (selected) {
                    // REQ-009: 名称と住所を、それぞれの欄に入れる(以前は「名称(住所)」を1つの欄に入れていた)
                    setDeliveryPlace(selected.name);
                    setDeliveryPlaceAddress(selected.address || "");
                  }
                }
              }}
              disabled={isLocked}
            >
              <option value="">-- 営業拠点から選択 --</option>
              {businessLocations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  [{loc.id}] {loc.name}
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="納品場所(倉庫から選択)">
            <select
              className={`${formFieldInputClass} cursor-pointer`}
              value={deliveryWarehouseId}
              onChange={(e) => {
                const selectedId = e.target.value;
                setDeliveryWarehouseId(selectedId);
                if (selectedId) {
                  setDeliveryLocationId("");
                  const selected = warehouses.find((w) => w.id === selectedId);
                  if (selected) {
                    // REQ-009: 名称と住所を、それぞれの欄に入れる(以前は「名称(住所)」を1つの欄に入れていた)
                    setDeliveryPlace(selected.name);
                    setDeliveryPlaceAddress(selected.address || "");
                  }
                }
              }}
              disabled={isLocked}
            >
              <option value="">-- 倉庫から選択 --</option>
              {warehouses.map((wh) => (
                <option key={wh.id} value={wh.id}>
                  [{wh.id}] {wh.name}
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="支払条件">
            <input
              className={formFieldInputClass}
              value={paymentTerms}
              onChange={(e) => setPaymentTerms(e.target.value)}
              disabled={isLocked}
            />
          </FormField>
        </div>

        <details className="border border-slate-200 rounded-lg">
          <summary className="cursor-pointer text-xs font-bold text-slate-600 px-3 py-2 select-none">
            📮 発注書印字用の自社情報(未入力時は会社設定の既定値を使用)
          </summary>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 p-3 pt-1">
            <FormField label="自社名(印字用)">
              <input
                className={formFieldInputClass}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                disabled={isLocked}
              />
            </FormField>
            <FormField label="自社部署(印字用)">
              <input
                className={formFieldInputClass}
                value={companyDepartment}
                onChange={(e) => setCompanyDepartment(e.target.value)}
                disabled={isLocked}
              />
            </FormField>
            <FormField label="自社住所(印字用)">
              <input
                className={formFieldInputClass}
                value={companyAddress}
                onChange={(e) => setCompanyAddress(e.target.value)}
                disabled={isLocked}
              />
            </FormField>
            <FormField label="自社電話番号(印字用)">
              <input
                className={formFieldInputClass}
                value={companyTel}
                onChange={(e) => setCompanyTel(e.target.value)}
                disabled={isLocked}
              />
            </FormField>
            <FormField label="自社FAX番号(印字用)">
              <input
                className={formFieldInputClass}
                value={companyFax}
                onChange={(e) => setCompanyFax(e.target.value)}
                disabled={isLocked}
              />
            </FormField>
          </div>
        </details>

        <AdvanceTransactionField
          idPrefix="po"
          advanceLabel="前払"
          documentLabel="前払の支払"
          settlementLabel="払"
          transactionType={transactionType}
          onTransactionTypeChange={setTransactionType}
          settled={isPaid}
          settledAt={paidAt}
          advanceDocument={advancePayment}
          // 保存済みの前払の発注だけ、前払の支払を作れる(支払管理の登録の権限。サーバーでも確かめる)
          onCreateDocument={editingId && savedTransactionType === "ADVANCE" ? handleCreateAdvancePayment : undefined}
          canCreateDocument={canCreatePayment}
          isCreatingDocument={isCreatingAdvancePayment}
          documentHref="/purchase/payment"
          disabled={isLocked}
        />
        {advancePaymentMessage && (
          <p className={`text-xs font-bold ${advancePaymentMessage.type === "error" ? "text-red-700" : "text-emerald-800"}`}>
            {advancePaymentMessage.text}
          </p>
        )}

        <FormField label="社内備考・メモ">
          <textarea
            className={`${formFieldInputClass} h-16 resize-none`}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            disabled={isLocked}
          />
        </FormField>

        <PurchaseOrderItemsTable
          items={items}
          allItems={allItems}
          units={units}
          taxCategories={taxCategories}
          accounts={accounts}
          isLocked={isLocked}
          onItemTypeChange={onItemTypeChange}
          onItemChange={updateItemRow}
          onItemMasterSelect={onItemMasterSelect}
          onItemQuantityChange={onItemQuantityChange}
          onAddItemRow={addItemRow}
          onRemoveItemRow={removeItemRow}
          onMoveItemUp={moveItemUp}
          onMoveItemDown={moveItemDown}
          calcSubTotal={calcSubTotal}
          calcGrossSubTotal={calcGrossSubTotal}
          calcDiscountTotal={calcDiscountTotal}
          calcTax={calcTax}
          calcTaxBreakdown={calcTaxBreakdown}
          calcTotal={calcTotal}
        />

        <PurchaseOrderDeliveryDateReflection
          value={deliveryDateReflection}
          onChange={setDeliveryDateReflection}
          hasLinkedItems={items.some(
            (it) => !!it.salesOrderItemId || !!it.purchaseRequestItemId,
          )}
          canSaveDeliveryDatesOnly={!!editingId && editingStatus === "APPROVED"}
          isLocked={isLocked}
          isSubmitting={isSubmitting}
          onSaveDeliveryDatesOnly={onSaveDeliveryDatesOnly}
        />

        <PurchaseOrderAttachmentsSection
          orderId={editingId || ""}
          attachments={attachments}
          isLocked={isLocked}
          onAddAttachmentRow={onAddAttachmentRow}
          onRemoveAttachmentRow={onRemoveAttachmentRow}
          onFileSelection={onFileSelection}
          onFileNameChange={onAttachmentFileNameChange}
          onExternalUrlChange={onAttachmentExternalUrlChange}
        />

        {editingId && editingStatus === "APPROVED" && (
          <PurchaseOrderReceiptProgress
            orderId={editingId}
            canCompleteDirectShipment={canUpdate}
            directSalesOrderId={isDirectShipment ? directSalesOrderId : null}
            directLinkedOrderItemIds={items
              .filter((item) => item.id && item.salesOrderItemId)
              .map((item) => item.id as string)}
            outsideInventoryLines={items
              .filter((item) => item.inputType === "DIRECT")
              .map((item, idx) => ({ key: item.id ?? `direct-${idx}`, name: item.itemName || item.itemId, quantity: item.quantity }))}
          />
        )}

        {editingId && editingStatus === "DRAFT" && isPurchaseOrderWfEnabled && !isLocked && (
          <ApplicantDepartmentSelect
            departments={applicantDepartments}
            value={applicantDepartmentSurrogateId}
            onChange={setApplicantDepartmentSurrogateId}
          />
        )}

        {!isLocked && (
          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <Button className="flex-1" type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? "処理を実行中..."
                : isApprovedEdit
                  ? "🔒 変更を申請する"
                  : editingId
                    ? "保存"
                    : "この内容で下書き保存"}
            </Button>

            {editingId &&
              editingStatus === "DRAFT" &&
              isPurchaseOrderWfEnabled && (
                <Button
                  variant="success"
                  className="flex-1"
                  disabled={isSubmitting}
                  onClick={onSubmitForApproval}
                >
                  {isSubmitting ? "処理を実行中..." : "🚀 承認を申請する"}
                </Button>
              )}

            {editingId &&
              editingStatus === "DRAFT" &&
              !isPurchaseOrderWfEnabled && (
                <Button
                  variant="success"
                  className="flex-1"
                  disabled={isSubmitting}
                  onClick={onSubmitForApproval}
                >
                  {isSubmitting ? "処理を実行中..." : "✅ このまま確定する"}
                </Button>
              )}

            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2.5 border border-slate-300 bg-white text-slate-800 text-xs font-bold rounded-lg hover:bg-slate-50"
            >
              ↩ 一覧画面へ戻る
            </button>
          </div>
        )}

        {isReadOnly && !isLockedByApproval && (
          <div className="flex pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2.5 border border-slate-300 bg-white text-slate-800 text-xs font-bold rounded-lg hover:bg-slate-50"
            >
              ↩ 一覧画面へ戻る
            </button>
          </div>
        )}
      </div>
    </form>
  );
}
