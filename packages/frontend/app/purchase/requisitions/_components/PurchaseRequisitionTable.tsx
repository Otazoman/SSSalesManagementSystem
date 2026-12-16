"use client";

import { DataTable } from "../../../_shared/ui/DataTable";
import { PurchaseRequisitionRecord } from "../_types";
import { useUserNames } from "../../../_shared/hooks/use-master-names";
import { StatusBadge } from "../../../_shared/ui/StatusBadge";
import {
  PENDING_UPDATE_REQUEST_BADGE,
  getDocumentLifecycleStatus,
} from "../../../_shared/status/document-lifecycle-status";
import { formatJstDate } from "shared/date/jst-date";

const CATEGORY_LABEL: Record<string, string> = {
  ONE_TIME: "都度",
  PERIODIC: "定期",
  PREPAYMENT: "前払",
};

interface PurchaseRequisitionTableProps {
  // BUG-080: 承認機能が無効なら、承認済み(APPROVED)を「確定」と表示する(省略時は「承認済み」)
  approvalEnabled?: boolean;
  requisitions: PurchaseRequisitionRecord[];
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  isSubmitting: boolean;
  onSelectEdit: (r: PurchaseRequisitionRecord) => void;
  onDeleteLink: (r: PurchaseRequisitionRecord) => void;
  // Phase4: 「コピーして下書き作成」。ステータス問わず、別レコードとして新規複製する
  onCopyToNewDraft: (r: PurchaseRequisitionRecord) => void;
  // BUG-099: 「内容確認」(見積の一覧と同じ参照用パネル)
  onPreview?: (r: PurchaseRequisitionRecord) => void;
  // BUG-102: 申請者・入力者を名前で出すためのユーザー一覧
  sortBy?: string | null;
  sortDirection?: "asc" | "desc";
  sortKeys?: { key: string; direction: "asc" | "desc" }[];
  onSortChange?: (key: string) => void;
}

export function PurchaseRequisitionTable({
  approvalEnabled,
  requisitions,
  canCreate,
  canUpdate,
  canDelete,
  isSubmitting,
  onSelectEdit,
  onDeleteLink,
  onCopyToNewDraft,
  onPreview,
  sortBy,
  sortDirection,
  sortKeys,
  onSortChange,
}: PurchaseRequisitionTableProps) {
  // 申請者・入力者の氏名は、この一覧に出ている従業員番号だけを読む(PERF-15)
  const userNames = useUserNames(requisitions.flatMap((r) => [r.applicantId, r.inputPersonEmployeeNumber]));
  const userName = (employeeNumber?: string | null) => userNames(employeeNumber) || "-";
  return (
    <DataTable
      columns={[
        { key: "id", label: "申請番号", sortable: true },
        { key: "title", label: "件名", sortable: true },
        // BUG-102: 申請者・入力者(見積の一覧の「自社担当者」「入力担当者」と同じ)
        { key: "applicantId", label: "申請者", sortable: true },
        { key: "inputPersonEmployeeNumber", label: "入力者", sortable: true },
        // BUG-099: 申請日は作成日(created_at)。BUG-104: 見積の一覧と同じく、入力者の後に並べる
        { key: "createdAt", label: "申請日", sortable: true },
        { key: "requestType", label: "購買区分", sortable: true },
        { key: "attachments", label: "添付" },
        // 見積の一覧と同じく、合計金額の後にステータス
        { key: "totalAmount", label: "合計金額", align: "right", sortable: true },
        { key: "status", label: "ステータス", sortable: true },
        { key: "preview", label: "内容確認", align: "center" },
        { key: "actions", label: "操作", align: "center" },
      ]}
      data={requisitions}
      emptyMessage="該当するデータはありません"
      sortBy={sortBy}
      sortDirection={sortDirection}
      sortKeys={sortKeys}
      onSortChange={onSortChange}
      renderRow={(r) => (
        <tr
          key={r.id}
          className="hover:bg-slate-50 transition-colors cursor-pointer"
          onClick={() => onSelectEdit(r)}
        >
          <td className="px-4 py-3 font-mono text-xs font-bold text-slate-900">{r.id}</td>
          <td className="px-4 py-3 font-semibold text-slate-900">{r.title}</td>
          <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{userName(r.applicantId)}</td>
          <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{userName(r.inputPersonEmployeeNumber)}</td>
          <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
            {r.createdAt ? formatJstDate(new Date(r.createdAt)) : "-"}
          </td>
          <td className="px-4 py-3 text-xs text-slate-700">
            {CATEGORY_LABEL[r.requestType] || r.requestType}
          </td>
          <td className="px-4 py-3 text-xs whitespace-nowrap">
            {r.attachments && r.attachments.length > 0 ? (
              <span className="inline-flex items-center gap-1 font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded text-[11px] border border-indigo-100">
                📎 あり
              </span>
            ) : (
              <span className="text-slate-500 italic">なし</span>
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
          <td
            className="px-4 py-3 text-center space-x-4 whitespace-nowrap"
            onClick={(e) => e.stopPropagation()}
          >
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
            <button
              type="button"
              onClick={() => void onCopyToNewDraft(r)}
              disabled={!canCreate || isSubmitting}
              className={`font-bold ${
                canCreate && !isSubmitting
                  ? "text-slate-800 hover:underline cursor-pointer"
                  : "text-slate-800 no-underline cursor-not-allowed"
              }`}
            >
              コピー
            </button>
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
