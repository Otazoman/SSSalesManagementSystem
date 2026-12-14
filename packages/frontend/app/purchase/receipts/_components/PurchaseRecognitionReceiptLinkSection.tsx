import React, { useState } from "react";
import type { PickerRow } from "../../../_shared/ui/DocumentPickerList";
import { PurchaseRecognitionReceiptPickerModal } from "./PurchaseRecognitionReceiptPickerModal";

interface PurchaseRecognitionReceiptLinkSectionProps {
  partnerId: string;
  selectedReceiptIds: string[];
  onChange: (ids: string[]) => void;
}

// L-1-b: この仕入の対象となる検収記録(入庫)を選ぶ。同じ納品を「検収から」「仕入から」の両方で
// 支払って二重支払になるのを、支払作成時の警告で気づけるようにするための紐づけ(任意・複数可)
// BUG-162: 候補の一覧は選ぶモーダルで出す。選んだ検収の番号・日付・発注番号を出す(この画面で選んでいない紐づけは番号だけを出す)
export function PurchaseRecognitionReceiptLinkSection({
  partnerId,
  selectedReceiptIds,
  onChange,
}: PurchaseRecognitionReceiptLinkSectionProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [rowsById, setRowsById] = useState<Record<string, PickerRow>>({});

  const toggle = (row: PickerRow) => {
    if (selectedReceiptIds.includes(row.id)) {
      onChange(selectedReceiptIds.filter((x) => x !== row.id));
      return;
    }
    setRowsById((prev) => ({ ...prev, [row.id]: row }));
    onChange([...selectedReceiptIds, row.id]);
  };

  const remove = (id: string) => onChange(selectedReceiptIds.filter((x) => x !== id));

  return (
    <div className="border border-slate-200 rounded-lg p-3 bg-white space-y-2">
      <div>
        <div className="text-xs font-bold text-slate-800">対象検収(任意)</div>
        <p className="text-[11px] text-slate-700">
          この仕入の元になった検収記録(入庫)を選ぶと、支払作成時に同じ納品の二重支払を警告できます。
        </p>
      </div>

      {!partnerId && (
        <p className="text-[11px] text-slate-700">仕入先を選択すると、検収記録を選べます。</p>
      )}

      <ul className="divide-y divide-slate-100 border border-slate-200 rounded">
        {selectedReceiptIds.length === 0 && (
          <li className="px-2 py-1.5 text-xs bg-white text-slate-700">指定しない</li>
        )}
        {selectedReceiptIds.map((id) => {
          const row = rowsById[id] ?? { id };
          return (
            <li key={id} className="px-2 py-1.5 text-xs bg-white text-slate-900 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-mono font-bold text-indigo-600 break-all">{row.id}</span>
              {row.date && <span className="text-slate-700">{row.date}</span>}
              {row.note && <span className="text-slate-700">{row.note}</span>}
              <button
                type="button"
                onClick={() => remove(id)}
                className="ml-auto px-2 py-1 rounded border border-slate-300 bg-white text-slate-800 text-xs font-bold hover:bg-slate-50"
              >
                外す
              </button>
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        onClick={() => setPickerOpen(true)}
        disabled={!partnerId}
        className="px-3 py-2 rounded border border-slate-300 bg-white text-slate-800 text-xs font-bold enabled:hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        選ぶ
      </button>

      {pickerOpen && (
        <PurchaseRecognitionReceiptPickerModal
          partnerId={partnerId}
          selectedIds={selectedReceiptIds}
          onToggle={toggle}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}
