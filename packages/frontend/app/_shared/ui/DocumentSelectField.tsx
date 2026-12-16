"use client";

import type { PickerRow } from "./DocumentPickerList";
import { usePartnerNames } from "../hooks/use-master-names";

// BUG-162: 伝票を「選ぶ」欄。今選んでいる伝票(番号・件名・取引先名・補足)を出し、「選ぶ」で一覧のモーダルを開き、「解除」で外す。
// 選んでいない時は「指定しない」と出す。件名・取引先名が無い時は、番号と補足だけを出す。
// 取引先名は、選んでいる伝票の取引先の ID だけを by-ids で読む(PERF-13)。
// 選ぶ操作(モーダル)と選んだ後の処理は呼び出し側が持つ(この部品は表示と開閉の操作だけ)。

export interface DocumentSelectFieldProps {
  /** 欄の見出し(例: 「受注から選ぶ(任意・出庫は受注残と直接消込します)」) */
  label: string;
  /** 今選んでいる伝票。選んでいない時は null */
  selected: PickerRow | null;
  /** 「選ぶ」を押した時(モーダルを開く) */
  onPick: () => void;
  /** 「解除」を押した時 */
  onClear: () => void;
  disabled?: boolean;
}

export function DocumentSelectField({ label, selected, onPick, onClear, disabled = false }: DocumentSelectFieldProps) {
  const partnerName = usePartnerNames([selected?.partnerId]);
  const partner = selected ? partnerName(selected.partnerId) : "";

  return (
    <div>
      <p className="text-sm text-slate-800 block mb-1">{label}</p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-0 border border-slate-300 rounded px-2 py-2 bg-white text-sm text-slate-900">
          {selected ? (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className="font-mono font-bold text-indigo-600 break-all">{selected.id}</span>
              {selected.title && <span className="font-semibold text-slate-800 break-all">{selected.title}</span>}
              {selected.note && <span className="text-slate-700 break-all">{selected.note}</span>}
              {partner && <span className="text-slate-700 break-all">{partner}</span>}
            </span>
          ) : (
            <span className="text-slate-700">指定しない</span>
          )}
        </div>
        <button
          type="button"
          onClick={onPick}
          disabled={disabled}
          className="px-3 py-2 rounded border border-slate-300 bg-white text-slate-800 text-xs font-bold enabled:hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          選ぶ
        </button>
        {selected && (
          <button
            type="button"
            onClick={onClear}
            disabled={disabled}
            className="px-3 py-2 rounded border border-slate-300 bg-white text-slate-800 text-xs font-bold enabled:hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            解除
          </button>
        )}
      </div>
    </div>
  );
}
