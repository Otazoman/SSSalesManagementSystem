import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "./use-api-fetch";
import { selectAllUrlOfList } from "../api/select-all-url";

/** 「条件に合う全件を選択」の結果の表示(SelectionBar に出す) */
export interface SelectAllNotice {
  tone: "info" | "error";
  text: string;
}

export interface UseSelectAllMatchingOptions<T> {
  /** 全件取得の API のパス(例: /api/sales-orders/select-all) */
  selectAllPath: string;
  /** 適用中の検索条件から作った一覧の URL(page・limit・並び順は外して使う)。読めない時は null */
  listUrl: string | null;
  /** 取得した行を選択に加える(useListSelection の addRows)。加えた件数を返す */
  addRows: (rows: T[]) => number;
}

/**
 * PERF-12: 適用中の検索条件に合う全件を、サーバーから取得して選択に加える。
 * 上限超過などの 400 は、サーバーの案内文をそのまま error として出す。
 */
export function useSelectAllMatching<T>({ selectAllPath, listUrl, addRows }: UseSelectAllMatchingOptions<T>) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ key: string; notice: SelectAllNotice } | null>(null);

  const key = listUrl ? selectAllUrlOfList(selectAllPath, listUrl) : null;

  // 取得中に条件が変わったら、古い条件の結果を選択に入れない
  const keyRef = useRef(key);
  useEffect(() => {
    keyRef.current = key;
  }, [key]);

  const selectAllMatching = useCallback(async () => {
    if (!key) return;
    setLoading(true);
    setResult(null);
    try {
      const data = await apiFetch<{ items: T[] }>(key, {
        defaultErrorMessage: "条件に合う行の取得に失敗しました",
      });
      if (keyRef.current !== key) return;
      const items = data.items ?? [];
      const added = addRows(items);
      const total = items.length;
      const text =
        total === 0
          ? "条件に合う行はありません"
          : added === total
            ? `条件に合う ${total.toLocaleString("ja-JP")} 件を選びました`
            : `条件に合う ${total.toLocaleString("ja-JP")} 件のうち、選択できる ${added.toLocaleString("ja-JP")} 件を選びました`;
      setResult({ key, notice: { tone: "info", text } });
    } catch (err) {
      if (keyRef.current !== key) return;
      const text = err instanceof Error ? err.message : "条件に合う行の取得に失敗しました";
      setResult({ key, notice: { tone: "error", text } });
    } finally {
      setLoading(false);
    }
  }, [key, addRows]);

  // 表示する結果は、今の条件のものだけ(条件を変えたら古い結果は出さない)
  const notice = result && result.key === key ? result.notice : null;

  return { selectAllMatching, loading, notice, available: key !== null };
}
