"use client";

import { useRef, useState } from "react";
import { displayUserName } from "../../../_shared/user-name";
import { Button } from "../../../_shared/ui/Button";
import { usePagePermissions } from "../../../_shared/app/use-page-permission";
import { usePaginationSetting } from "../../../_shared/hooks/use-pagination-setting";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { importCsvByDocument } from "../../../_shared/csv-documents";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { Pagination } from "../../../_shared/ui/Pagination";
import { StatusPillTabs } from "../../../_shared/ui/StatusPillTabs";
import { DataTable } from "../../../_shared/ui/DataTable";
import { StatusBadge } from "../../../_shared/ui/StatusBadge";
import { getApprovalResultStatus } from "../../../_shared/status/approval-result-status";
import { useReturnHistory } from "../_hooks/useReturnHistory";
import { ReturnRecord } from "../_types";

const STATUS_OPTIONS = [
  { value: "", label: "🌐 すべて" },
  { value: "UNAPPROVED", label: "🟡 承認申請中" },
  { value: "APPROVED", label: "🟢 承認済み" },
  { value: "REMANDED", label: "🔴 差戻し" },
  { value: "CANCELED", label: "🔵 取下げ" },
];

const DIRECTION_LABELS: Record<string, string> = {
  OUTBOUND: "仕入先へ返品",
  INBOUND: "得意先から返品",
};

const inputClass =
  "w-full text-sm border border-slate-300 rounded px-2 py-2 bg-white text-slate-900";

interface ReturnHistoryPanelProps {
  onEdit?: (returnId: string, record: ReturnRecord) => void;
}

export function ReturnHistoryPanel({ onEdit }: ReturnHistoryPanelProps) {
  // TSK-020: CSV の取込は登録の権限、差戻しの修正(PUT)は更新の権限で確かめる(サーバーと同じ)
  const { isReturnWfEnabled, canCreate, canUpdate } = usePagePermissions();
  const { paginationEnabled } = usePaginationSetting();
  const history = useReturnHistory(paginationEnabled, true);
  const csvInputRef = useRef<HTMLInputElement>(null);

  const [message, setMessageState] = useState<{
    message?: string;
    error?: string;
  }>({});
  const [importing, setImporting] = useState(false);
  const { download: downloadCsv } = useCsvDownload({
    fileNamePrefix: "stock_returns_export",
    onError: (msg) => setMessageState({ error: msg }),
  });

  const handleCsvImportChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMessageState({});
    setImporting(true);

    const reader = new FileReader();
    reader.onload = async (event) => {
      const csvText = event.target?.result;
      if (typeof csvText !== "string") {
        setImporting(false);
        return;
      }
      try {
        // TSK-016: 伝票ごとに分けて1件ずつ送る(1回の送信で D1 を使える回数の上限を超えないように)
        let serverMessage = "";
        const count = await importCsvByDocument(csvText, null, async (documentCsv) => {
          const res = await apiFetch<{ message?: string }>(`${history.baseUrl}/bulk-register`, {
            method: "POST",
            json: { csvData: documentCsv },
            defaultErrorMessage: "CSVインポートに失敗しました",
          });
          serverMessage = res.message ?? "";
          return res;
        });
        // サーバーの成功メッセージは伝票1件ごとの結果なので、複数伝票の時は件数を前に付ける
        setMessageState({
          message:
            count === 1 && serverMessage
              ? serverMessage
              : `${count} 件の伝票を処理しました。${serverMessage}`,
        });
        void history.refetch();
      } catch (err: unknown) {
        setMessageState({
          error:
            err instanceof Error ? err.message : "CSVインポートに失敗しました",
        });
      } finally {
        setImporting(false);
        e.target.value = "";
      }
    };
    reader.readAsText(file, "UTF-8");
  };

  return (
    <div className="space-y-4">
      <MessageBanner message={message.message} error={message.error} />

      <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="text-sm text-slate-800 block mb-1">方向</label>
            <select
              value={history.direction}
              onChange={(e) => history.setDirection(e.target.value)}
              className={`${inputClass} cursor-pointer`}
            >
              <option value="">🌐 すべて</option>
              <option value="OUTBOUND">仕入先へ返品</option>
              <option value="INBOUND">得意先から返品</option>
            </select>
          </div>
          <div>
            <label className="text-sm text-slate-800 block mb-1">
              日付(From)
            </label>
            <input
              type="date"
              value={history.dateFrom}
              onChange={(e) => history.setDateFrom(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="text-sm text-slate-800 block mb-1">
              日付(To)
            </label>
            <input
              type="date"
              value={history.dateTo}
              onChange={(e) => history.setDateTo(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="text-sm text-slate-800 block mb-1">作成者</label>
            <select
              value={history.createdBy}
              onChange={(e) => history.setCreatedBy(e.target.value)}
              className={`${inputClass} cursor-pointer`}
            >
              <option value="">🌐 すべて</option>
              {history.users.map((u) => (
                <option key={u.id} value={u.employeeNumber}>
                  {u.employeeNumber} ({u.name})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm text-slate-800 block mb-1">品目</label>
            <select
              value={history.itemId}
              onChange={(e) => history.setItemId(e.target.value)}
              className={`${inputClass} cursor-pointer`}
            >
              <option value="">🌐 すべて</option>
              {history.items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.id} ({i.name})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm text-slate-800 block mb-1">倉庫</label>
            <select
              value={history.warehouseId}
              onChange={(e) => history.setWarehouseId(e.target.value)}
              className={`${inputClass} cursor-pointer`}
            >
              <option value="">🌐 すべて</option>
              {history.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm text-slate-800 block mb-1">
              ロケーション
            </label>
            <select
              value={history.locationId}
              onChange={(e) => history.setLocationId(e.target.value)}
              className={`${inputClass} cursor-pointer`}
            >
              <option value="">🌐 すべて</option>
              {history.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={history.clearFilters}
            className="text-sm text-slate-800 hover:text-slate-900 font-bold cursor-pointer"
          >
            条件をクリア
          </button>
        </div>
      </div>

      <div className="flex flex-wrap justify-between items-center bg-slate-50 p-3 rounded-lg border border-slate-200 gap-4">
        <StatusPillTabs
          options={STATUS_OPTIONS}
          value={history.status}
          onChange={history.setStatus}
        />
        <div className="flex items-center space-x-3 shrink-0">
          <span className="text-xs font-bold text-slate-700 bg-slate-200/60 px-2.5 py-1 rounded-full">
            該当件数:{" "}
            <span className="font-black text-indigo-600">{history.total}</span>{" "}
            件
          </span>
          <button
            type="button"
            onClick={() => csvInputRef.current?.click()}
            disabled={importing || !canCreate}
            title={
              isReturnWfEnabled
                ? "承認機能が有効なため、CSV の伝票は承認申請中で取り込みます。承認されると在庫に反映されます"
                : !canCreate
                  ? "登録する権限が無いため、CSVインポートは利用できません"
                  : undefined
            }
            className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
          >
            {importing ? "インポート中..." : "📤 CSVインポート"}
          </button>
          {isReturnWfEnabled && (
            <span className="text-xs text-slate-600">
              承認機能が有効なため、CSV の伝票は承認申請中で取り込みます。承認されると在庫に反映されます
            </span>
          )}
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv"
            className="hidden"
            disabled={importing || !canCreate}
            onChange={handleCsvImportChange}
          />
          <button
            type="button"
            onClick={() => void downloadCsv(history.csvDownloadUrl)}
            className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm cursor-pointer"
          >
            📥 CSVダウンロード
          </button>
          <button
            type="button"
            onClick={() => void history.refetch()}
            className="text-xs border border-slate-300 px-3 py-1.5 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm cursor-pointer"
          >
            {history.loading ? "更新中..." : "🔄 再読込"}
          </button>
        </div>
      </div>

      <DataTable
        columns={[
          { key: "id", label: "ID", sortable: true },
          { key: "itemId", label: "品目", sortable: true },
          { key: "locationId", label: "ロケーション", sortable: true },
          { key: "direction", label: "方向", sortable: true },
          { key: "quantity", label: "数量", align: "right", sortable: true },
          { key: "returnDate", label: "返品日", sortable: true },
          { key: "returnReason", label: "返品理由", sortable: true },
          { key: "status", label: "ステータス", sortable: true },
          { key: "createdBy", label: "作成者", sortable: true },
          { key: "actions", label: "" },
        ]}
        data={history.returns}
        loading={history.loading}
        emptyMessage="該当するデータはありません"
        sortBy={history.sortBy}
        sortDirection={history.sortDirection}
        sortKeys={history.sortKeys}
        onSortChange={history.setSort}
        renderRow={(r) => (
          <tr key={r.id} className="hover:bg-slate-50 text-sm">
            <td className="px-4 py-2 font-mono font-semibold">{r.id}</td>
            <td className="px-4 py-2 font-semibold">{r.itemId}</td>
            <td className="px-4 py-2">{r.locationId}</td>
            <td className="px-4 py-2">
              {DIRECTION_LABELS[r.direction] || r.direction}
            </td>
            <td className="px-4 py-2 text-right font-bold">{r.quantity}</td>
            <td className="px-4 py-2">
              {new Date(r.returnDate).toLocaleDateString("ja-JP")}
            </td>
            <td
              className="px-4 py-2 text-slate-700 max-w-xs truncate"
              title={r.returnReason || undefined}
            >
              {r.returnReason || "-"}
            </td>
            <td className="px-4 py-2">
              <StatusBadge {...getApprovalResultStatus(r.status)} />
            </td>
            <td className="px-4 py-2 text-slate-700">{displayUserName(history.users, r.createdBy)}</td>
            <td className="px-4 py-2 text-right">
              {r.status === "REMANDED" && onEdit && canUpdate && (
                <Button
                  variant="success"
                  size="sm"
                  onClick={() => onEdit(r.id, r)}
                >
                  ✏️ 修正して再申請
                </Button>
              )}
            </td>
          </tr>
        )}
      />

      <Pagination
        paginationEnabled={paginationEnabled}
        page={history.page}
        totalPages={history.totalPages}
        total={history.total}
        limit={history.limit}
        onPageChange={history.setPage}
        onLimitChange={history.setLimit}
      />
    </div>
  );
}
