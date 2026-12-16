import { useState } from "react";

export interface UseListSelectionOptions<T> {
  /** 行のID(選択状態のキー) */
  getId: (row: T) => string;
  /**
   * 検索・絞り込みの条件を直列化した文字列。変わると選択を解除する。
   * ページ番号は含めない(ページを移っても選択は保持する)。
   */
  resetKey: string;
  /** false の行は選択できない(画面の既存の選択可否ルールをそのまま渡す)。省略時は全行選択可 */
  isSelectable?: (row: T) => boolean;
}

interface SelectionState<T> {
  resetKey: string;
  rows: Map<string, T>;
}

/**
 * 一覧の行選択(一括操作用)。ページをまたいで選択を保持する。
 * 選択した行は行データのスナップショット(Map<id, row>)で持つので、現在のページに無い行も
 * 一括操作で状態・内容を参照できる。resetKey が変わったら選択を解除する。
 * PERF-12: 一覧が常にページ送りになったため、画面ごとの local state から共通hookへ移した。
 */
export function useListSelection<T>({ getId, resetKey, isSelectable }: UseListSelectionOptions<T>) {
  const [state, setState] = useState<SelectionState<T>>({ resetKey, rows: new Map() });

  // 条件が変わったら、描画前に選択を空にする(条件を元に戻した時に古い選択が復活しないように state も更新する)
  if (state.resetKey !== resetKey) {
    setState({ resetKey, rows: new Map() });
  }

  const current: Map<string, T> = state.resetKey === resetKey ? state.rows : new Map<string, T>();
  const canSelect = (row: T) => (isSelectable ? isSelectable(row) : true);

  // 既存の選択を複製して書き換える(state は直接変更しない)
  const mutate = (fn: (next: Map<string, T>) => void) => {
    setState((prev) => {
      const base = prev.resetKey === resetKey ? prev.rows : new Map<string, T>();
      const next = new Map(base);
      fn(next);
      return { resetKey, rows: next };
    });
  };

  const isSelected = (id: string) => current.has(id);

  const toggle = (row: T) => {
    if (!canSelect(row)) return;
    const id = getId(row);
    mutate((next) => {
      if (next.has(id)) next.delete(id);
      else next.set(id, row);
    });
  };

  // 現在のページの行(選択可能な行のみ)を対象に、全選択・全解除を切り替える。
  // 全部選択済みなら、このページの行だけ解除する(他のページの選択は残す)
  const togglePage = (rows: T[]) => {
    const selectable = rows.filter(canSelect);
    mutate((next) => {
      const allSelected = selectable.length > 0 && selectable.every((r) => next.has(getId(r)));
      for (const row of selectable) {
        const id = getId(row);
        if (allSelected) next.delete(id);
        else next.set(id, row);
      }
    });
  };

  // 行をまとめて選択に加える(全件選択・条件に合う全件の取得結果など)。選択できない行は加えない。
  // 戻り値は実際に加えた件数(選択できた行の数)。
  const addRows = (rows: T[]): number => {
    const selectable = rows.filter(canSelect);
    mutate((next) => {
      for (const row of selectable) next.set(getId(row), row);
    });
    return selectable.length;
  };

  const isPageAllSelected = (rows: T[]) => {
    const selectable = rows.filter(canSelect);
    return selectable.length > 0 && selectable.every((r) => current.has(getId(r)));
  };

  const isPageIndeterminate = (rows: T[]) => {
    const someSelected = rows.some((r) => current.has(getId(r)));
    return someSelected && !isPageAllSelected(rows);
  };

  const clear = () => {
    setState({ resetKey, rows: new Map() });
  };

  return {
    selectedIds: Array.from(current.keys()),
    selectedRows: Array.from(current.values()),
    count: current.size,
    isSelected,
    toggle,
    togglePage,
    addRows,
    isPageAllSelected,
    isPageIndeterminate,
    clear,
  };
}
