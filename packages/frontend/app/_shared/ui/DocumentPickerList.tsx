"use client";

import type { ReactNode } from "react";
import { formatJstDate } from "shared/date/jst-date";
import { usePartnerNames } from "../hooks/use-master-names";

// BUG-162: 伝票を一覧から選ぶ画面の表示部品。検索欄・一覧・件数とページ送りを出す。
// 件数とページ送りは会社設定のページネーションの有無に関係なく出す(Pagination.tsx は設定がオフだと描かないため使わない)。
// 1行は 番号・件名(空なら「(件名なし)」、件名の無い種類の伝票なら出さない)・取引先名・日付・金額。値の無い項目は出さない。
// 取引先名は、今の頁に出している行の取引先の ID だけを by-ids で読む(見つからない時は ID を出す・PERF-13)。

/** 一覧の1行に出す値。値が無い項目は null/undefined にする */
export interface PickerRow {
  id: string;
  /** 件名。件名の無い種類の伝票(出荷指示・入荷指示・入庫)では省く(undefined) */
  title?: string | null;
  partnerId?: string | null;
  date?: string | null;
  amount?: number | null;
  /** 補足(例: 元の受注番号・発注番号・状態)。無ければ出さない */
  note?: string | null;
}

export interface DocumentPickerListProps<T> {
  items: T[];
  /** 項目(1件)を1行の値にする */
  toRow: (item: T) => PickerRow;
  onSelect: (item: T) => void;
  keyword: string;
  onKeywordChange: (value: string) => void;
  /** 読み込み中。一覧が出ている間は前の一覧を薄く出す */
  loading: boolean;
  /** 読み込みの失敗。空文字なら失敗していない */
  error: string;
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (page: number) => void;
  /** 0件の時の文言(既定: 該当するデータはありません) */
  emptyMessage?: string;
  /** 検索欄の上に出す補足 */
  description?: ReactNode;
}

export function DocumentPickerList<T>({
  items,
  toRow,
  onSelect,
  keyword,
  onKeywordChange,
  loading,
  error,
  page,
  totalPages,
  total,
  onPageChange,
  emptyMessage = "該当するデータはありません",
  description,
}: DocumentPickerListProps<T>) {
  const partnerName = usePartnerNames(items.map((item) => toRow(item).partnerId));
  const pageCount = Math.max(totalPages, 1);

  return (
    <div className="space-y-3">
      {description}
      {error && (
        <div role="alert" className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-xs font-bold rounded-lg">
          ⚠️ {error}
        </div>
      )}
      <input
        type="text"
        aria-label="番号または件名で検索"
        placeholder="番号または件名で検索"
        value={keyword}
        onChange={(e) => onKeywordChange(e.target.value)}
        className="w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900 placeholder-slate-500 focus:border-indigo-600 focus:outline-none"
      />

      {loading && items.length === 0 ? (
        <p className="text-xs text-slate-700 text-center py-6">読み込み中...</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-slate-700 text-center py-6">{emptyMessage}</p>
      ) : (
        <>
          {loading && <p className="text-xs text-slate-700">読み込み中...</p>}
          <ul
            aria-busy={loading}
            className={`border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-hidden ${loading ? "opacity-60" : ""}`}
          >
            {items.map((item) => {
              const row = toRow(item);
              const partner = partnerName(row.partnerId);
              const date = row.date ? formatJstDate(new Date(row.date)) : null;
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(item)}
                    className="w-full text-left px-3 py-2.5 bg-white hover:bg-indigo-50/50 transition-colors flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs"
                  >
                    <span className="min-w-0">
                      <span className="font-mono font-bold text-indigo-600 break-all">{row.id}</span>
                      {row.title !== undefined && (
                        <span className="ml-2 font-semibold text-slate-800 break-all">{row.title || "(件名なし)"}</span>
                      )}
                      {row.note && <span className="ml-2 text-slate-700 break-all">{row.note}</span>}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-700 shrink-0">
                      {partner && <span>{partner}</span>}
                      {date && <span className="font-mono">{date}</span>}
                      {typeof row.amount === "number" && (
                        <span className="font-mono font-bold text-slate-900">¥{row.amount.toLocaleString()}</span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {total > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-700">
          <span className="font-bold">{`${page} / ${pageCount} ページ(全 ${total} 件)`}</span>
          <div className="flex w-full sm:w-auto gap-2">
            <button
              type="button"
              onClick={() => onPageChange(page - 1)}
              disabled={page <= 1}
              className="flex-1 sm:flex-none px-3 py-2 rounded border border-slate-300 bg-white text-slate-800 font-bold enabled:hover:bg-slate-50 disabled:text-slate-500 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              前へ
            </button>
            <button
              type="button"
              onClick={() => onPageChange(page + 1)}
              disabled={page >= pageCount}
              className="flex-1 sm:flex-none px-3 py-2 rounded border border-slate-300 bg-white text-slate-800 font-bold enabled:hover:bg-slate-50 disabled:text-slate-500 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              次へ
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
