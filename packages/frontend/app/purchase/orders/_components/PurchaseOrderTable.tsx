"use client";

import { formatJstDate } from "shared/date/jst-date";
import { DataTable } from "../../../_shared/ui/DataTable";
import { PageSelectCheckbox } from "../../../_shared/ui/SelectionBar";
import { PurchaseOrderRecord } from "../_types";
import { usePartnerNames, useUserNames } from "../../../_shared/hooks/use-master-names";
import { StatusBadge } from "../../../_shared/ui/StatusBadge";
import {
  PENDING_UPDATE_REQUEST_BADGE,
  getDocumentLifecycleStatus,
} from "../../../_shared/status/document-lifecycle-status";

interface PurchaseOrderTableProps {
  // BUG-080: 承認機能が無効なら、承認済み(APPROVED)を「確定」と表示する(省略時は「承認済み」)
  approvalEnabled?: boolean;
  orders: PurchaseOrderRecord[];
  selectedOrderIds: string[];
  /** このページの全選択・全解除 */
  onTogglePage: () => void;
  pageAllSelected: boolean;
  pageIndeterminate: boolean;
  onSelectToggle: (id: string) => void;
  canUpdate: boolean;
  canDelete: boolean;
  isSubmitting: boolean;
  onSelectEdit: (r: PurchaseOrderRecord) => void;
  onDeleteLink: (r: PurchaseOrderRecord) => void;
  // 新規要望(2026-10-19): 過去の発注を複写して新規作成する(承認機能が有効な場合は押せない)
  onCopy?: (r: PurchaseOrderRecord) => void;
  canCopy?: boolean;
  sortBy?: string | null;
  sortDirection?: "asc" | "desc";
  sortKeys?: { key: string; direction: "asc" | "desc" }[];
  onSortChange?: (key: string) => void;
  // BUG-101: 「内容確認」(見積・購買申請の一覧と同じ参照用パネル)
  onPreview?: (r: PurchaseOrderRecord) => void;
  // BUG-102: 発注担当者・入力者を名前で出すためのユーザー一覧
}

export function PurchaseOrderTable({
  approvalEnabled,
  orders,
  selectedOrderIds,
  onSelectToggle,
  onTogglePage,
  pageAllSelected,
  pageIndeterminate,
  canUpdate,
  canDelete,
  isSubmitting,
  onSelectEdit,
  onDeleteLink,
  onCopy,
  canCopy = false,
  sortBy,
  sortDirection,
  sortKeys,
  onSortChange,
  onPreview,
}: PurchaseOrderTableProps) {
  // 発注担当者・入力者の氏名は、この一覧に出ている従業員番号だけを読む(PERF-15)
  const userNames = useUserNames(orders.flatMap((o) => [o.purchasePersonEmployeeNumber, o.inputPersonEmployeeNumber]));
  const userName = (employeeNumber?: string | null) => userNames(employeeNumber) || "-";
  // 表示中の発注の取引先だけ、名前を by-ids で読む(PERF-13)
  const supplierName = usePartnerNames(orders.map((o) => o.partnerId));
  const partnerName = (partnerId?: string | null) => supplierName(partnerId) || "-";

  return (
    <DataTable
      columns={[
        {
          key: "select",
          label: (
            <div className="flex flex-col items-center gap-1">
              <PageSelectCheckbox
                checked={pageAllSelected}
                indeterminate={pageIndeterminate}
                onChange={onTogglePage}
              />
              <span className="text-[10px] text-slate-700">選択</span>
            </div>
          ),
          align: "center",
        },
        { key: "id", label: "発注番号", sortable: true },
        { key: "title", label: "件名", sortable: true },
        { key: "partnerId", label: "仕入先", sortable: true, className: "min-w-[10rem] whitespace-nowrap" },
        // BUG-102: 発注担当者・入力者(見積の一覧の「自社担当者」「入力担当者」と同じ)
        { key: "purchasePersonEmployeeNumber", label: "発注担当者", sortable: true },
        { key: "inputPersonEmployeeNumber", label: "入力者", sortable: true },
        // BUG-095: 発注日。BUG-104: 見積の一覧(見積日は入力担当者の後)と同じく、入力者の後に並べる
        { key: "orderDate", label: "発注日", sortable: true },
        { key: "attachments", label: "添付" },
        // 見積の一覧と同じく、合計金額の後にステータス
        { key: "totalAmount", label: "合計金額", align: "right", sortable: true },
        { key: "status", label: "ステータス", sortable: true },
        { key: "preview", label: "内容確認", align: "center" },
        { key: "actions", label: "操作", align: "center" },
      ]}
      // 列が多いため、狭い画面では表の枠内で横スクロールにする(仕入先などが1文字ずつ折り返さないように)
      minWidth={1300}
      data={orders}
      sortBy={sortBy}
      sortDirection={sortDirection}
      sortKeys={sortKeys}
      onSortChange={onSortChange}
      emptyMessage="該当するデータはありません"
      renderRow={(r) => (
        <tr key={r.id} className="hover:bg-slate-50 transition-colors cursor-pointer" onClick={() => onSelectEdit(r)}>
          <td className="px-4 py-3 text-center" onClick={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              // メール送信は承認済(APPROVED)の発注書PDFにのみ意味があるため、下書き等は選択させない
              // (見積(QuoteTable.tsx)・受注(OrderTable.tsx)と同じガード)
              disabled={r.status !== "APPROVED"}
              checked={selectedOrderIds.includes(r.id)}
              onChange={() => onSelectToggle(r.id)}
              className="disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            />
          </td>
          <td className="px-4 py-3 font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
            {r.id}
            {r.transactionType === "ADVANCE" && (
              <span
                className={`ml-1.5 font-sans text-[11px] font-bold px-1.5 py-0.5 rounded border ${
                  r.isPaid ? "text-emerald-800 bg-emerald-50 border-emerald-200" : "text-amber-800 bg-amber-50 border-amber-200"
                }`}
              >
                {r.isPaid ? "前払済" : "前払 未払"}
              </span>
            )}
          </td>
          <td className="px-4 py-3 font-semibold text-slate-900">{r.title || "-"}</td>
          <td className="min-w-[10rem] whitespace-nowrap px-4 py-3 text-xs text-slate-700">{partnerName(r.partnerId)}</td>
          <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{userName(r.purchasePersonEmployeeNumber)}</td>
          <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{userName(r.inputPersonEmployeeNumber)}</td>
          <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
            {r.orderDate ? formatJstDate(new Date(r.orderDate)) : "-"}
          </td>
          <td className="px-4 py-3 whitespace-nowrap">
            {r.attachments && r.attachments.length > 0 ? (
              <span className="inline-flex items-center gap-1 font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded text-[11px] border border-indigo-100">
                📎 あり
              </span>
            ) : (
              <span className="text-slate-600 italic">なし</span>
            )}
          </td>
          {/* 見積の一覧と同じく、合計金額の後にステータス */}
          <td className="px-4 py-3 text-right text-xs font-mono text-slate-700">
            ¥{Number(r.totalAmount || 0).toLocaleString()}
          </td>
          <td className="px-4 py-3">
            <div className="flex flex-col items-start gap-1">
              <StatusBadge {...getDocumentLifecycleStatus(r.status, { approvalEnabled })} />
              {/* BUG-158: 承認待ちの変更申請がある時は、承認済みの下に並べて出す */}
              {approvalEnabled !== false && r.hasPendingUpdateRequest && (
                <StatusBadge {...PENDING_UPDATE_REQUEST_BADGE} />
              )}
            </div>
          </td>
          <td className="px-4 py-3 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
            {/* BUG-105: 見積・受注・売上・仕入の一覧と同じ「確認」の文字のボタン */}
            <button
              type="button"
              onClick={() => onPreview?.(r)}
              disabled={!onPreview}
              className="font-bold text-indigo-600 hover:text-indigo-900 hover:underline cursor-pointer transition-colors text-xs disabled:opacity-50"
            >
              確認
            </button>
          </td>
          <td className="px-4 py-3 text-center space-x-4 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => onSelectEdit(r)}
              disabled={!canUpdate || isSubmitting}
              className={`font-bold ${
                canUpdate && !isSubmitting
                  ? "text-indigo-600 hover:underline cursor-pointer"
                  : "text-slate-800 no-underline cursor-not-allowed"
              }`}
            >
              変更
            </button>
            {onCopy && (
              <button
                type="button"
                onClick={() => void onCopy(r)}
                disabled={!canCopy || isSubmitting}
                title={
                  canCopy
                    ? "この発注の内容を複写して新規作成します"
                    : "承認機能有効時は「購買申請から発注を作成」より起票してください"
                }
                className={`font-bold ${
                  canCopy && !isSubmitting
                    ? "text-slate-800 hover:text-slate-900 hover:underline cursor-pointer"
                    : "text-slate-800 no-underline cursor-not-allowed opacity-50"
                }`}
              >
                複写
              </button>
            )}
            {r.status !== "PENDING_DELETION" && (
              <button
                type="button"
                onClick={() => void onDeleteLink(r)}
                disabled={!canDelete || isSubmitting}
                className={`font-bold ${
                  canDelete && !isSubmitting
                    ? "text-red-600 hover:underline cursor-pointer"
                    : "text-slate-800 no-underline cursor-not-allowed"
                }`}
              >
                削除
              </button>
            )}
          </td>
        </tr>
      )}
    />
  );
}
