import React from "react";
import type { TransactionType } from "../transaction-type";

// REQ-030 手順5: 受注・発注の「取引区分」と前受・前払の印。
// 印は取引区分が前受・前払の時だけ出す(区分ができる前に印を付けた「通常」の伝票は、印が見えるよう出したままにする)。
// 区分を「通常」に戻した時は印と日付を外す
interface Props {
  idPrefix: string;
  /** "前受"(受注) / "前払"(発注) */
  advanceLabel: string;
  /** 印のラベル(例: 前受: 入金完了済み) */
  markLabel: string;
  transactionType: TransactionType;
  onTransactionTypeChange: (v: TransactionType) => void;
  marked: boolean;
  onMarkedChange: (v: boolean) => void;
  markedAt: string;
  onMarkedAtChange: (v: string) => void;
  disabled?: boolean;
}

export function AdvanceTransactionField({
  idPrefix,
  advanceLabel,
  markLabel,
  transactionType,
  onTransactionTypeChange,
  marked,
  onMarkedChange,
  markedAt,
  onMarkedAtChange,
  disabled = false,
}: Props) {
  const showMark = transactionType === "ADVANCE" || marked;
  return (
    <div className="flex flex-wrap items-center gap-2 bg-amber-50/60 border border-amber-200 rounded-lg px-3 py-2">
      <label htmlFor={`${idPrefix}-transaction-type`} className="text-xs font-bold text-slate-800">
        取引区分
      </label>
      <select
        id={`${idPrefix}-transaction-type`}
        className="border border-slate-300 rounded px-2 py-1 text-base sm:text-xs bg-white text-slate-900 disabled:opacity-60"
        value={transactionType}
        onChange={(e) => {
          const next = e.target.value as TransactionType;
          onTransactionTypeChange(next);
          if (next === "NORMAL") {
            onMarkedChange(false);
            onMarkedAtChange("");
          }
        }}
        disabled={disabled}
      >
        <option value="NORMAL">通常</option>
        <option value="ADVANCE">{advanceLabel}</option>
      </select>
      {showMark && (
        <>
          <input
            id={`${idPrefix}-advance-mark`}
            type="checkbox"
            checked={marked}
            onChange={(e) => onMarkedChange(e.target.checked)}
            disabled={disabled}
            className="cursor-pointer ml-2"
          />
          <label htmlFor={`${idPrefix}-advance-mark`} className="text-xs font-bold text-slate-700 cursor-pointer">
            {markLabel}
          </label>
          {marked && (
            <input
              type="date"
              aria-label={`${advanceLabel}の日付`}
              className="border border-slate-300 rounded px-2 py-1 text-base sm:text-xs bg-white text-slate-900 w-40"
              value={markedAt}
              onChange={(e) => onMarkedAtChange(e.target.value)}
              disabled={disabled}
            />
          )}
        </>
      )}
    </div>
  );
}
