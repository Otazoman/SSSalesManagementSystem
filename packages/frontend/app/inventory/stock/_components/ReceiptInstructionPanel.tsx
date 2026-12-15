"use client";

import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { MasterLoadErrorNotice } from "../../../_shared/ui/MasterLoadErrorNotice";
import { Pagination } from "../../../_shared/ui/Pagination";
import type { ReceiptInstructionEditTarget, ReceiptInstructionCreatePrefill } from "../_hooks/useReceiptInstructionForm";
import { useReceiptInstructionPanelState } from "../_hooks/useReceiptInstructionPanelState";
import { ReceiptInstructionForm } from "./ReceiptInstructionForm";
import { ReceiptInstructionHistoryControls } from "./ReceiptInstructionHistoryControls";
import { ReceiptInstructionTable } from "./ReceiptInstructionTable";

export interface ReceiptInstructionPanelProps {
  initialEditTarget?: ReceiptInstructionEditTarget | null;
  onEditConsumed?: () => void;
  // Item9: 発注画面の「入荷指示を作成する」・入荷指示画面の「発注から選ぶ」からの自動prefill(任意)
  createPrefill?: ReceiptInstructionCreatePrefill | null;
}

export function ReceiptInstructionPanel(props: ReceiptInstructionPanelProps) {
  const s = useReceiptInstructionPanelState(props);

  return (
    <div className="space-y-6">
      {(s.message.message || s.message.error) && (
        <MessageBanner message={s.message.message} error={s.message.error} />
      )}
      {s.form.error && <MessageBanner error={s.form.error} />}
      <MasterLoadErrorNotice failures={[...s.form.masterLoadFailures, ...s.history.masterLoadFailures]} />

      <ReceiptInstructionForm
        editTarget={s.editTarget}
        setEditTarget={s.setEditTarget}
        form={s.form}
        canSubmitForm={s.canSubmitForm}
        isReceivingInstructionWfEnabled={s.isReceivingInstructionWfEnabled}
        departments={s.departments}
      />

      <ReceiptInstructionHistoryControls
        history={s.history}
        downloadCsv={s.downloadCsv}
      />

      <ReceiptInstructionTable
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
