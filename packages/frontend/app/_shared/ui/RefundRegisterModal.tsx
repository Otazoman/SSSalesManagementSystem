"use client";
import { useState } from "react";
import { Modal } from "./Modal";
import { FormActions } from "./FormActions";
import { todayJst } from "shared/date/jst-date";
import { REFUND_JOURNAL_LABELS, REFUND_SOURCE_LABELS, type RefundPayload } from "../refunds";

const INPUT_CLASS =
  "w-full border border-slate-400 rounded px-2 py-1.5 bg-white text-slate-900 placeholder-slate-500 text-base sm:text-xs";

interface RefundRegisterModalProps {
  sourceType: RefundPayload["sourceType"];
  sourceId: string;
  // 返金できる残り(この額まで返せる)
  maxAmount: number;
  onClose: () => void;
  onSubmit: (payload: RefundPayload) => Promise<boolean>;
}

/**
 * REQ-030 手順4a・4b: 返金の登録(得意先へ・仕入先から)。元の伝票(単体入金・単体支払・合計がマイナスの請求・支払)の返金できる残りまで登録できる。
 * 仕訳は元の伝票ごとに決まり、登録した時に自動で作る(承認が有効なら承認された時)
 */
export function RefundRegisterModal({ sourceType, sourceId, maxAmount, onClose, onSubmit }: RefundRegisterModalProps) {
  const [refundDate, setRefundDate] = useState(todayJst());
  const [amount, setAmount] = useState(String(maxAmount));
  const [method, setMethod] = useState("BANK_TRANSFER");
  const [memo, setMemo] = useState("");
  const [saving, setSaving] = useState(false);
  const amountNumber = Number(amount);
  const canSubmit = !!refundDate && amountNumber >= 1 && amountNumber <= maxAmount;

  const submit = async () => {
    setSaving(true);
    try {
      const ok = await onSubmit({ sourceType, sourceId, refundDate, amount: amountNumber, method, memo: memo || undefined });
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`返金を登録(${REFUND_SOURCE_LABELS[sourceType]}[${sourceId}])`}
      onClose={onClose}
      warnOnDiscard
      footer={
        <FormActions mode="create" onCancel={onClose} onSubmit={() => void submit()} loading={saving} submitDisabled={!canSubmit} />
      }
    >
      <p className="text-xs text-slate-700">
        返金できる残り: <span className="font-bold font-mono">¥{maxAmount.toLocaleString()}</span>
        (仕訳は「{REFUND_JOURNAL_LABELS[sourceType]}」を自動で作ります)
      </p>
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-800">返金日 *</span>
          <input type="date" value={refundDate} onChange={(e) => setRefundDate(e.target.value)} className={INPUT_CLASS} />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-800">返金額(円) *</span>
          <input
            type="number"
            min={1}
            max={maxAmount}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={INPUT_CLASS}
            aria-label="返金額"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-800">返金方法</span>
          <select value={method} onChange={(e) => setMethod(e.target.value)} className={INPUT_CLASS}>
            <option value="BANK_TRANSFER">銀行振込</option>
            <option value="CASH">現金</option>
            <option value="OTHER">その他</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-800">摘要</span>
          <input type="text" value={memo} onChange={(e) => setMemo(e.target.value)} className={INPUT_CLASS} />
        </label>
      </div>
      {amountNumber > maxAmount && (
        <p className="text-xs font-bold text-red-700">返金できる残り(¥{maxAmount.toLocaleString()})を超えています</p>
      )}
    </Modal>
  );
}
