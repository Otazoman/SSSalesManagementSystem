import React, { useState } from "react";
import { QuoteRecord } from "../_types";
import { Button } from "../../../_shared/ui/Button";

interface QuoteFormHeaderProps {
  editingId: string | null;
  quoteId: string;
  status: QuoteRecord["status"];
  isMailSending: boolean;
  siblingVersions: QuoteRecord[];
  onOpenEditForm: (id: string) => void;
  onOpenMailModal: () => void;
  // REQ-002: includeOrderForm が true なら、見積書の後ろにご発注書を付ける
  onGeneratePDF: (id: string, options?: { includeOrderForm?: boolean }) => void;
  // TSK-020: メール送信は更新の権限で確かめる(サーバーの send-email と同じ)
  canSendMail?: boolean;
}

export function QuoteFormHeader({
  editingId,
  quoteId,
  status,
  isMailSending,
  siblingVersions,
  onOpenEditForm,
  onOpenMailModal,
  onGeneratePDF,
  canSendMail = true,
}: QuoteFormHeaderProps) {
  const [includeOrderForm, setIncludeOrderForm] = useState(false);
  const isApproved = status === "APPROVED";
  return (
    <div className="flex flex-col gap-3 border-b pb-3 lg:flex-row lg:items-start lg:justify-between">
      <h3 className="min-w-0 break-words text-sm font-black text-slate-900">
        {editingId
          ? `📄 見積台帳の詳細・編集 (現在の管理コード: ${quoteId})`
          : "➕ 新規見積発行データの起票"}
      </h3>
      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
        {editingId && siblingVersions.length > 1 && (
          <div className="flex items-center gap-1.5 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200 text-xs">
            <span className="font-bold text-slate-700">Ver.切替:</span>
            <select
              value={quoteId}
              onChange={(e) => e.target.value && onOpenEditForm(e.target.value)}
              className="text-[11px] font-medium text-indigo-700 bg-white border border-slate-300 rounded px-1.5 py-0.5 focus:outline-none"
            >
              {siblingVersions.map((q) => {
                const parts = q.id.split("-");
                const revNum = parts[parts.length - 1];
                return (
                  <option key={q.id} value={q.id}>
                    枝番: {revNum} (Ver.{revNum})
                  </option>
                );
              })}
            </select>
          </div>
        )}
        {editingId && (
          <>
            {/* メール送信ボタン(単独送信スイッチ) */}
            <Button
              size="sm"
              disabled={!isApproved || isMailSending || !canSendMail}
              onClick={onOpenMailModal}
              title={
                !canSendMail
                  ? "見積を変更する権限が無いため、メール送信はできません"
                  : !isApproved
                    ? "ステータスが承認済み・確定の場合のみメール送信が可能です"
                    : ""
              }
            >
              {isMailSending ? "送信中..." : "📧 見積書をメール送信"}
            </Button>

            {/* REQ-002: 見積書の後ろにご発注書(お客様が記入・押印して返送する用紙)を付けるか */}
            <label className="inline-flex items-center gap-1 text-xs font-bold text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeOrderForm}
                disabled={!isApproved}
                onChange={(e) => setIncludeOrderForm(e.target.checked)}
                className="w-4 h-4 cursor-pointer disabled:cursor-not-allowed"
              />
              ご発注書を付ける
            </label>

            {/* PDF発行ボタン */}
            <Button
              variant="success"
              size="sm"
              disabled={!isApproved}
              onClick={() => onGeneratePDF(quoteId, { includeOrderForm })}
              title={
                !isApproved
                  ? "ステータスが承認済み・確定の場合のみPDF発行が可能です"
                  : ""
              }
            >
              📄 このバージョンのPDF見積書を発行
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
