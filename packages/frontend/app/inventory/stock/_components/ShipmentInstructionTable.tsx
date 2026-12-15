import { Fragment } from "react";
import { InstructionMailButton } from "./InstructionMailButton";
import { Button } from "../../../_shared/ui/Button";
import { DataTable } from "../../../_shared/ui/DataTable";
import { StatusBadge } from "../../../_shared/ui/StatusBadge";
import { getInstructionStatus } from "../../../_shared/status/approval-result-status";
import { DocumentCompletionControl } from "../../../_shared/ui/DocumentCompletionControl";
import { PageSelectCheckbox, SelectionBar } from "../../../_shared/ui/SelectionBar";
import { eligibleForPdf } from "./shipment-instruction-panel-shared";
import type { ShipmentInstructionPanelState } from "../_hooks/useShipmentInstructionPanelState";
import { usePartnerNames, useProductNames, useUserNames } from "../../../_shared/hooks/use-master-names";

export function ShipmentInstructionTable({
  history,
  canUpdate,
  selectedIds,
  clearSelected,
  selectAll,
  togglePageSelected,
  pageAllSelected,
  pageIndeterminate,
  bulkSending,
  handleBulkSend,
  toggleSelected,
  generatingPdfId,
  handleGeneratePdf,
  cancelingId,
  handleCancel,
  expandedId,
  expandedItems,
  expandLoading,
  toggleExpand,
  handleEdit,
  downloadInstructionCsv,
  setMessageState,
}: Pick<
  ShipmentInstructionPanelState,
  | "history"
  | "canUpdate"
  | "selectedIds"
  | "clearSelected"
  | "selectAll"
  | "togglePageSelected"
  | "pageAllSelected"
  | "pageIndeterminate"
  | "bulkSending"
  | "handleBulkSend"
  | "toggleSelected"
  | "generatingPdfId"
  | "handleGeneratePdf"
  | "cancelingId"
  | "handleCancel"
  | "expandedId"
  | "expandedItems"
  | "expandLoading"
  | "toggleExpand"
  | "handleEdit"
  | "downloadInstructionCsv"
  | "setMessageState"
>) {
  // 取引先・品目の名前は、表示する行の取引先と、消込状況に出す品目の id だけ読む(PERF-13)
  const partnerName = usePartnerNames(history.instructions.map((i) => i.partnerId));
  const userName = useUserNames(history.instructions.map((i) => i.createdBy));
  const itemName = useProductNames(expandedItems.map((item) => item.itemId));
  return (
    <>
      {(selectedIds.size > 0 || selectAll) && (
        <div className="flex items-center justify-between bg-indigo-50 border border-indigo-200 rounded-lg px-4 py-2.5">
          <SelectionBar count={selectedIds.size} onClear={clearSelected} selectAll={selectAll} />
          {selectedIds.size > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleBulkSend()}
                disabled={bulkSending || !canUpdate}
                className="text-sm bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white px-4 py-2 rounded font-bold cursor-pointer disabled:cursor-not-allowed"
              >
                {bulkSending
                  ? "⏳ 一括発行・送信中..."
                  : `📄 選択した指示書を一括発行・送信(${selectedIds.size}件)`}
              </button>
            </div>
          )}
        </div>
      )}

      <DataTable
        columns={[
          {
            key: "select",
            label: (
              <PageSelectCheckbox
                checked={pageAllSelected}
                indeterminate={pageIndeterminate}
                onChange={togglePageSelected}
              />
            ),
          },
          { key: "id", label: "ID", sortable: true },
          { key: "partnerId", label: "得意先", sortable: true },
          { key: "warehouseId", label: "倉庫", sortable: true },
          { key: "instructedShipDate", label: "出荷予定日", sortable: true },
          { key: "status", label: "ステータス", sortable: true },
          { key: "createdBy", label: "作成者", sortable: true },
          { key: "actions", label: "" },
        ]}
        data={history.instructions}
        loading={history.loading}
        emptyMessage="該当するデータはありません"
        sortBy={history.sortBy}
        sortDirection={history.sortDirection}
        sortKeys={history.sortKeys}
        onSortChange={history.setSort}
        renderRow={(i) => (
          <Fragment key={i.id}>
            <tr className="hover:bg-slate-50 text-sm">
              <td className="px-4 py-2">
                {eligibleForPdf(i.status) && (
                  <input
                    type="checkbox"
                    checked={selectedIds.has(i.id)}
                    onChange={() => toggleSelected(i)}
                    className="w-4 h-4 cursor-pointer"
                  />
                )}
              </td>
              <td className="px-4 py-2 font-mono font-semibold">{i.id}</td>
              <td className="px-4 py-2">{partnerName(i.partnerId) || "-"}</td>
              <td className="px-4 py-2">{i.warehouseId}</td>
              <td className="px-4 py-2">
                {i.instructedShipDate?.slice(0, 10)}
              </td>
              <td className="px-4 py-2">
                <StatusBadge {...getInstructionStatus(i.status)} />
              </td>
              <td className="px-4 py-2 text-slate-700">{userName(i.createdBy)}</td>
              <td className="px-4 py-2 text-right space-x-2 whitespace-nowrap">
                {eligibleForPdf(i.status) && (
                  <Button size="sm" onClick={() => void toggleExpand(i.id)}>
                    {expandedId === i.id ? "▲ 消込状況を閉じる" : "📋 消込状況"}
                  </Button>
                )}
                {i.status === "REMANDED" && canUpdate && (
                  <Button
                    variant="success"
                    size="sm"
                    onClick={() => void handleEdit(i.id)}
                  >
                    ✏️ 修正して再申請
                  </Button>
                )}
                {i.instructionDocumentR2Path && (
                  <Button
                    variant="success"
                    size="sm"
                    onClick={() =>
                      window.open(
                        `/api/shipment-instructions/${i.id}/document`,
                        "_blank",
                      )
                    }
                  >
                    📄 PDFを表示
                  </Button>
                )}
                {/* REQ-012: 案内メールは PDF の発行と同時に送らず、この操作で送る */}
                {i.instructionDocumentR2Path && canUpdate && (
                  <InstructionMailButton
                    kind="shipment"
                    instructionId={i.id}
                    warehouseId={i.warehouseId}
                    onResult={(result) => setMessageState(result)}
                  />
                )}
                <Button
                  size="sm"
                  onClick={() =>
                    void downloadInstructionCsv(
                      `/api/shipment-instructions/${i.id}/csv`,
                    )
                  }
                >
                  📊 指示データCSV
                </Button>
                {canUpdate &&
                  (i.status === "APPROVED" ||
                  i.status === "PARTIALLY_FULFILLED" ||
                  i.status === "FULFILLED") && (
                  <button
                    type="button"
                    onClick={() => void handleGeneratePdf(i.id)}
                    disabled={generatingPdfId === i.id}
                    className="text-sm bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white px-3 py-1.5 rounded font-bold cursor-pointer disabled:cursor-not-allowed"
                  >
                    {generatingPdfId === i.id
                      ? "⏳ 生成中..."
                      : i.instructionDocumentR2Path
                        ? "🔄 PDF再発行"
                        : "📄 指示書PDF発行"}
                  </button>
                )}
                {canUpdate &&
                  (i.status === "APPROVED" ||
                  i.status === "PARTIALLY_FULFILLED" ||
                  i.status === "REMANDED") && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => void handleCancel(i.id)}
                    disabled={cancelingId === i.id}
                  >
                    {cancelingId === i.id ? "⏳ 取消中..." : "🚫 取消"}
                  </Button>
                )}
              </td>
            </tr>
            {expandedId === i.id && (
              <tr className="bg-slate-50">
                <td colSpan={8} className="px-4 py-3 space-y-2">
                  {/* 進捗確認(閲覧専用)に表示される完了/進行中の手動設定。この画面の更新権限がある場合のみ変更できる */}
                  <DocumentCompletionControl
                    stageKey="shipment_instruction"
                    documentId={i.id}
                  />
                  {expandLoading ? (
                    <p className="text-xs text-slate-700">読み込み中...</p>
                  ) : (
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-slate-700">
                          <th className="text-left py-1 font-bold">品目</th>
                          <th className="text-left py-1 font-bold">ロット</th>
                          <th className="text-right py-1 font-bold">
                            指示数量
                          </th>
                          <th className="text-right py-1 font-bold">
                            消込済み
                          </th>
                          <th className="text-right py-1 font-bold">残数量</th>
                        </tr>
                      </thead>
                      <tbody>
                        {expandedItems.map((item) => (
                          <tr
                            key={item.id}
                            className={
                              (item.remainingQuantity ??
                                item.instructedQuantity) > 0
                                ? "text-amber-700 font-bold"
                                : "text-slate-700"
                            }
                          >
                            <td className="py-1">{itemName(item.itemId)}</td>
                            <td className="py-1">{item.lotNumber}</td>
                            <td className="py-1 text-right">
                              {item.instructedQuantity}
                            </td>
                            <td className="py-1 text-right">
                              {item.fulfilledQuantity ?? 0}
                            </td>
                            <td className="py-1 text-right">
                              {item.remainingQuantity ??
                                item.instructedQuantity}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </td>
              </tr>
            )}
          </Fragment>
        )}
      />
    </>
  );
}
