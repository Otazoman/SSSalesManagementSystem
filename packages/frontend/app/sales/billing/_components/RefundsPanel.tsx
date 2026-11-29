"use client";
import { useCallback, useEffect, useState } from "react";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { ReconciliationApprovalBadge } from "../../../_shared/ui/ReconciliationApprovalBadge";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { METHOD_LABELS } from "../../../_shared/payment-method-labels";
import { deleteRefund, listRefunds } from "../_hooks/refund-api";
import type { RefundRecord } from "../_types";

interface RefundsPanelProps {
  canDelete: boolean;
}

/**
 * REQ-030 手順4a: 請求管理の「返金」タブ。得意先への返金(単体入金・合計がマイナスの請求とつなぐ)の一覧と削除。
 * 返金の登録は、単体入金の一覧(入金(単体入金)タブ)と、合計がマイナスの請求の詳細から行う
 */
export function RefundsPanel({ canDelete }: RefundsPanelProps) {
  const confirm = useConfirm();
  const [rows, setRows] = useState<RefundRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listRefunds());
    } catch (err) {
      setError(err instanceof Error ? err.message : "返金の取得に失敗しました");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  const remove = async (refund: RefundRecord) => {
    if (!(await confirm(`返金[${refund.id}]を削除しますか？`))) return;
    setError("");
    setMessage("");
    try {
      setMessage(await deleteRefund(refund.id));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "返金の削除に失敗しました");
    }
  };

  return (
    <div className="w-full space-y-4">
      <div className="border-b pb-3 border-slate-200">
        <h2 className="text-lg font-black text-slate-900">💴 返金(得意先へ)</h2>
        <p className="text-xs text-slate-700 mt-1">
          受け取りすぎた入金の返金です。単体入金の返金は「入金(単体入金)」タブの一覧から、合計がマイナスの請求の返金は請求の詳細から登録します。
          登録すると仕訳(単体入金は「仮受金 / 現金預金」、請求は「売掛金 / 現金預金」)を自動で作ります。仕訳にした返金は削除できません。
        </p>
      </div>
      <MessageBanner message={message} error={error} />
      {loading ? (
        <p className="text-xs text-slate-700">読み込み中...</p>
      ) : (
        <div className="overflow-auto border border-slate-200 rounded">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-100 text-slate-800">
              <tr>
                {["返金番号", "返金日", "取引先", "元の伝票", "金額", "方法", "摘要", ""].map((h) => (
                  <th key={h} className="px-3 py-1.5 text-left whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-slate-700">
                    返金はありません
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 font-mono font-bold">{r.id}</td>
                  <td className="px-3 py-2 font-mono">{r.refundDate.slice(0, 10)}</td>
                  <td className="px-3 py-2">{r.partnerId}</td>
                  <td className="px-3 py-2 font-mono">
                    {r.sourceType === "CASH_RECEIPT" ? "単体入金" : "請求"}[{r.sourceId}]
                  </td>
                  <td className="px-3 py-2 font-mono font-bold text-right">
                    <span className="inline-flex items-center gap-1">
                      <ReconciliationApprovalBadge status={r.approvalStatus} />¥{r.amount.toLocaleString()}
                    </span>
                  </td>
                  <td className="px-3 py-2">{METHOD_LABELS[r.method] || r.method}</td>
                  <td className="px-3 py-2">{r.memo ?? ""}</td>
                  <td className="px-3 py-2">
                    {canDelete && r.approvalStatus !== "PENDING" && (
                      <button
                        onClick={() => void remove(r)}
                        className="px-2 py-0.5 border border-red-600 text-red-800 rounded bg-white hover:bg-red-50 font-semibold"
                      >
                        削除
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
