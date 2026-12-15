"use client";

import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { MasterLoadErrorNotice } from "../../../_shared/ui/MasterLoadErrorNotice";
import { Pagination } from "../../../_shared/ui/Pagination";
import type { ShipmentInstructionEditTarget, ShipmentInstructionCreatePrefill } from "../_hooks/useShipmentInstructionForm";
import { useShipmentInstructionPanelState } from "../_hooks/useShipmentInstructionPanelState";
import { ShipmentInstructionForm } from "./ShipmentInstructionForm";
import { ShipmentInstructionHistoryControls } from "./ShipmentInstructionHistoryControls";
import { ShipmentInstructionTable } from "./ShipmentInstructionTable";

export interface ShipmentInstructionPanelProps {
  initialEditTarget?: ShipmentInstructionEditTarget | null;
  onEditConsumed?: () => void;
  // Item7残課題6 Phase B: 「受注から選ぶ」で選択した受注ID(任意)
  fromSalesOrderId?: string | null;
  // Item7残課題6 Phase A: 受注画面の「出荷指示を作成する」からの自動prefill(任意)
  createPrefill?: ShipmentInstructionCreatePrefill | null;
}

export function ShipmentInstructionPanel(props: ShipmentInstructionPanelProps) {
  const s = useShipmentInstructionPanelState(props);

  return (
    <div className="space-y-6">
      {(s.message.message || s.message.error) && (
        <MessageBanner message={s.message.message} error={s.message.error} />
      )}
      {s.form.error && <MessageBanner error={s.form.error} />}
      <MasterLoadErrorNotice failures={[...s.form.masterLoadFailures, ...s.history.masterLoadFailures]} />

      <ShipmentInstructionForm
        editTarget={s.editTarget}
        setEditTarget={s.setEditTarget}
        form={s.form}
        canSubmitForm={s.canSubmitForm}
        isShippingInstructionWfEnabled={s.isShippingInstructionWfEnabled}
        departments={s.departments}
      />

      <ShipmentInstructionHistoryControls
        history={s.history}
        downloadCsv={s.downloadCsv}
      />

      <ShipmentInstructionTable
        history={s.history}
        canUpdate={s.canUpdate}
        selectedIds={s.selectedIds}
        clearSelected={s.clearSelected}
        selectAll={s.selectAll}
        togglePageSelected={s.togglePageSelected}
        pageAllSelected={s.pageAllSelected}
        pageIndeterminate={s.pageIndeterminate}
        bulkSending={s.bulkSending}
        handleBulkSend={s.handleBulkSend}
        toggleSelected={s.toggleSelected}
        generatingPdfId={s.generatingPdfId}
        handleGeneratePdf={s.handleGeneratePdf}
        cancelingId={s.cancelingId}
        handleCancel={s.handleCancel}
        expandedId={s.expandedId}
        expandedItems={s.expandedItems}
        expandLoading={s.expandLoading}
        toggleExpand={s.toggleExpand}
        handleEdit={s.handleEdit}
        downloadInstructionCsv={s.downloadInstructionCsv}
        setMessageState={s.setMessageState}
      />

      <Pagination
        page={s.history.page}
        totalPages={s.history.totalPages}
        total={s.history.total}
        limit={s.history.limit}
        onPageChange={s.history.setPage}
        onLimitChange={s.history.setLimit}
      />
    </div>
  );
}
