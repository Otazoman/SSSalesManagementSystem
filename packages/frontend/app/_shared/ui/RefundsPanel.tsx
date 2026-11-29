"use client";
import { useCallback, useEffect, useState } from "react";
import { MessageBanner } from "./MessageBanner";
import { ReconciliationApprovalBadge } from "./ReconciliationApprovalBadge";
import { useConfirm } from "../hooks/use-confirm";
import { METHOD_LABELS } from "../payment-method-labels";
import { REFUND_SOURCE_LABELS, type RefundRecord } from "../refunds";

interface RefundsPanelProps {
  canDelete: boolean;
  title: string;
  description: string;
  // 返金の一覧・削除の API(得意先へ: /api/sales-refunds、仕入先から: /api/purchase-refunds)
  listRefunds: () => Promise<RefundRecord[]>;
  deleteRefund: (id: string) => Promise<string>;
}

/**
 * REQ-030 手順4a・4b: 請求管理・支払管理の「返金」タブ。返金(元の伝票とつなぐ)の一覧と削除。
 * 返金の登録は、単体入金・単体支払の一覧と、合計がマイナスの請求・支払の詳細から行う
 */
export function RefundsPanel({ canDelete, title, description, listRefunds, deleteRefund }: RefundsPanelProps) {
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
  }, [listRefunds]);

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
        <h2 className="text-lg font-black text-slate-900">{title}</h2>
        <p className="text-xs text-slate-700 mt-1">{description}</p>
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
                    {REFUND_SOURCE_LABELS[r.sourceType]}[{r.sourceId}]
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
