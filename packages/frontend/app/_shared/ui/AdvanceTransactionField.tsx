import React from "react";
import type { TransactionType } from "../transaction-type";

// REQ-030 手順5〜7: 受注・発注の「取引区分」と、前受・前払の状況。
// 前受済・前払済は、前受請求・前払の支払の消込が完了した時に自動で付く(手では付けない)。
// 前受・前払の取引では、保存済みの伝票から前受請求・前払の支払を作れる。作った後は取引区分を変えられない

export interface AdvanceDocumentSummary {
  id: string;
  status: string;
  totalAmount: number;
  reconciledAmount: number;
  reconciliationStatus: string;
}

interface Props {
  idPrefix: string;
  /** "前受"(受注) / "前払"(発注) */
  advanceLabel: string;
  /** "前受請求"(受注) / "前払の支払"(発注) */
  documentLabel: string;
  /** "入金"(受注) / "支払"(発注) */
  settlementLabel: string;
  transactionType: TransactionType;
  onTransactionTypeChange: (v: TransactionType) => void;
  /** 前受済・前払済(消込の完了で自動で付く) */
  settled: boolean;
  settledAt: string;
  advanceDocument?: AdvanceDocumentSummary | null;
  /** 保存済みの伝票の時だけ渡す。前受請求・前払の支払を作る */
  onCreateDocument?: () => void;
  canCreateDocument?: boolean;
  isCreatingDocument?: boolean;
  /** 前受請求・前払の支払を見る画面 */
  documentHref: string;
  disabled?: boolean;
}

export function AdvanceTransactionField({
  idPrefix,
  advanceLabel,
  documentLabel,
  settlementLabel,
  transactionType,
  onTransactionTypeChange,
  settled,
  settledAt,
  advanceDocument = null,
  onCreateDocument,
  canCreateDocument = false,
  isCreatingDocument = false,
  documentHref,
  disabled = false,
}: Props) {
  const isAdvance = transactionType === "ADVANCE";
  return (
    <div className="flex flex-wrap items-center gap-2 bg-amber-50/60 border border-amber-200 rounded-lg px-3 py-2">
      <label htmlFor={`${idPrefix}-transaction-type`} className="text-xs font-bold text-slate-800">
        取引区分
      </label>
      <select
        id={`${idPrefix}-transaction-type`}
        className="border border-slate-300 rounded px-2 py-1 text-base sm:text-xs bg-white text-slate-900 disabled:opacity-60"
        value={transactionType}
        onChange={(e) => onTransactionTypeChange(e.target.value as TransactionType)}
        // 前受請求・前払の支払を作った後は、取引区分を変えられない(サーバーでも断る)
        disabled={disabled || !!advanceDocument}
      >
        <option value="NORMAL">通常</option>
        <option value="ADVANCE">{advanceLabel}</option>
      </select>
      {isAdvance && (
        <span
          className={`text-xs font-bold px-2 py-0.5 rounded border ${
            settled ? "text-emerald-800 bg-emerald-50 border-emerald-200" : "text-amber-800 bg-white border-amber-300"
          }`}
        >
          {settled ? `${advanceLabel}済${settledAt ? `(${settledAt})` : ""}` : `${advanceLabel}: 未${settlementLabel}`}
        </span>
      )}
      {isAdvance && advanceDocument && (
        <span className="text-xs text-slate-700">
          {documentLabel}{" "}
          <a href={documentHref} className="font-mono font-bold text-indigo-700 underline">
            {advanceDocument.id}
          </a>{" "}
          (消込 ¥{advanceDocument.reconciledAmount.toLocaleString()} / ¥{advanceDocument.totalAmount.toLocaleString()})
        </span>
      )}
      {isAdvance && !advanceDocument && onCreateDocument && canCreateDocument && (
        <button
          type="button"
          onClick={onCreateDocument}
          disabled={disabled || isCreatingDocument}
          className="ml-auto text-xs font-bold bg-white text-slate-800 border border-slate-300 rounded px-2 py-1 hover:bg-slate-50 disabled:opacity-60"
        >
          {isCreatingDocument ? "作成中..." : `${documentLabel}を作成`}
        </button>
      )}
      {isAdvance && !advanceDocument && !onCreateDocument && (
        <span className="text-xs text-slate-600">保存すると{documentLabel}を作れます</span>
      )}
    </div>
  );
}
