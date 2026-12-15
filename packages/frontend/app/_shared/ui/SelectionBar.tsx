"use client";

import { useEffect, useRef } from "react";
import type { SelectAllNotice } from "../hooks/use-select-all-matching";

export interface SelectAllProps {
  onSelectAll: () => void;
  loading: boolean;
  /** 条件に合う全件を取得できない時(一覧の URL が無い等)は押せないようにする */
  disabled?: boolean;
  /** 直前の全件選択の結果(件数・上限超過などの案内) */
  notice?: SelectAllNotice | null;
}

interface SelectionBarProps {
  /** 選択中の件数(ページをまたいだ全件) */
  count: number;
  onClear: () => void;
  /**
   * 「条件に合う全件を選択」ボタン。一覧に行がある時だけ渡す(行が無ければ省略して出さない)。
   * 渡すと、件数が0件でもボタンを出す。
   */
  selectAll?: SelectAllProps;
}

/**
 * 一覧の選択件数・「選択を解除」・「条件に合う全件を選択」。
 * 件数が0件で全件選択も無い時は何も描画しない。一括操作ボタンの近く(同じ行)に置く。
 */
export function SelectionBar({ count, onClear, selectAll }: SelectionBarProps) {
  if (count === 0 && !selectAll) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {count > 0 && (
        <>
          <span className="font-bold text-slate-800">{count}件選択中</span>
          <button
            type="button"
            onClick={onClear}
            className="px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-800 font-bold hover:bg-slate-50 cursor-pointer"
          >
            選択を解除
          </button>
        </>
      )}
      {selectAll && (
        <>
          <button
            type="button"
            onClick={selectAll.onSelectAll}
            disabled={selectAll.loading || selectAll.disabled}
            className="px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-800 font-bold hover:bg-slate-50 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {selectAll.loading ? "読み込み中…" : "条件に合う全件を選択"}
          </button>
          {selectAll.notice && (
            <span
              role={selectAll.notice.tone === "error" ? "alert" : "status"}
              className={selectAll.notice.tone === "error" ? "font-bold text-red-700" : "text-slate-700"}
            >
              {selectAll.notice.text}
            </span>
          )}
        </>
      )}
    </div>
  );
}

interface PageSelectCheckboxProps {
  checked: boolean;
  indeterminate: boolean;
  disabled?: boolean;
  onChange: () => void;
}

/**
 * 一覧の見出しの全選択チェックボックス。対象は「このページ」の行だけ。
 * 一部だけ選択されている時は indeterminate(-)で表示する。
 */
export function PageSelectCheckbox({ checked, indeterminate, disabled, onChange }: PageSelectCheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label="このページを全選択"
      title="このページを全選択"
      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    />
  );
}
