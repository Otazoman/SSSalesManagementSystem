import React from "react";
import { StatusBadge } from "../../../_shared/ui/StatusBadge";
import {
  PENDING_UPDATE_REQUEST_BADGE,
  getDocumentLifecycleStatus,
} from "../../../_shared/status/document-lifecycle-status";

interface PurchaseOrderFormHeaderProps {
  editingId: string | null;
  editingStatus: string | null;
  // BUG-158: 承認待ちの変更申請があるか
  hasPendingUpdateRequest?: boolean;
  isSubmitting: boolean;
  onGeneratePdf: () => void;
  onOpenMailModal: (orderId: string) => void;
  // BUG-080: 承認機能が無効なら、承認済み(APPROVED)を「確定」と表示する(省略時は「承認済み」)
  approvalEnabled?: boolean;
  // TSK-020: メール送信は更新の権限で確かめる(サーバーの send-email と同じ)
  canSendMail?: boolean;
}

// J-2-b: sales/quotes/_components/QuoteFormHeader.tsx・sales/orders/_components/OrderFormHeader.tsxと
// 同じ位置(フォーム見出しの右側)・同じ見た目(ボタン)にメール送信・PDF発行ボタンを揃えたヘッダー。
// 以前はフォーム下部(明細・添付の後)にインライン配置されていた。
export function PurchaseOrderFormHeader({
  editingId,
  editingStatus,
  hasPendingUpdateRequest = false,
  isSubmitting,
  onGeneratePdf,
  onOpenMailModal,
  approvalEnabled,
  canSendMail = true,
}: PurchaseOrderFormHeaderProps) {
  const badge = editingStatus ? getDocumentLifecycleStatus(editingStatus, { approvalEnabled }) : null;
  const isApproved = editingStatus === "APPROVED";

  return (
    <div className="flex items-center justify-between border-b pb-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-black text-slate-900">
          {editingId ? `🛒 発注の詳細・編集 (管理番号: ${editingId})` : "➕ 新規発注の起票"}
        </h2>
        {badge && <StatusBadge {...badge} />}
        {/* BUG-158: 承認待ちの変更申請がある時は、状態の横に出す */}
        {approvalEnabled !== false && hasPendingUpdateRequest && (
          <StatusBadge {...PENDING_UPDATE_REQUEST_BADGE} />
        )}
      </div>
      {editingId && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!isApproved || isSubmitting || !canSendMail}
            onClick={() => onOpenMailModal(editingId)}
            title={
              !canSendMail
                ? "発注を変更する権限が無いため、メール送信はできません"
                : !isApproved
                  ? "ステータスが承認済み・確定の場合のみメール送信が可能です"
                  : ""
            }
            className={`font-bold text-xs px-3 py-2 rounded-lg shadow transition-colors ${
              isApproved && canSendMail
                ? "bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                : "bg-slate-200 text-slate-600 cursor-not-allowed shadow-none"
            }`}
          >
            📧 発注書をメール送信
          </button>

          <button
            type="button"
            disabled={!isApproved || isSubmitting}
            onClick={onGeneratePdf}
            title={!isApproved ? "ステータスが承認済み・確定の場合のみPDF発行が可能です" : ""}
            className={`font-bold text-xs px-4 py-2 rounded-lg shadow transition-colors ${
              isApproved
                ? "bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                : "bg-slate-200 text-slate-600 cursor-not-allowed shadow-none"
            }`}
          >
            📄 発注書PDFを発行
          </button>
        </div>
      )}
    </div>
  );
}
