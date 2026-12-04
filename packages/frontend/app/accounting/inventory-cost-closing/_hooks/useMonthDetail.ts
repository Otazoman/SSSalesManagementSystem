"use client";

import { useEffect, useState } from "react";
import type { InventoryMonthDetailResponse } from "shared/accounting/inventory-cost-closing";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { INVENTORY_COST_CLOSING_API } from "./useInventoryCostClosing";

export const MONTH_DETAIL_LIMIT_OPTIONS = [20, 50, 100];

/** 読み込みの結果(どの月・どのページの結果かを key で持つ。古い結果は無視する) */
interface DetailResult {
  key: string;
  detail: InventoryMonthDetailResponse | null;
  error: string;
}

/**
 * 選んだ締めた月の明細(品目ごと・ページング)。月が無い時は読まない。
 * refreshKey を変えると、同じ月でも読み直す(締め・締め直しの後に使う)。
 * 月を変えたら先頭のページに戻る(ページの状態を月と一緒に持つので、リセットの処理は要らない)。
 */
export function useMonthDetail(month: string | null, enabled: boolean, refreshKey: number) {
  const [pageState, setPageState] = useState<{ month: string | null; page: number }>({ month: null, page: 1 });
  const [limit, setLimit] = useState(MONTH_DETAIL_LIMIT_OPTIONS[1]);
  const [result, setResult] = useState<DetailResult | null>(null);

  const page = pageState.month === month ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ month, page: next });
  const key = enabled && month ? `${month}|${page}|${limit}|${refreshKey}` : null;

  useEffect(() => {
    if (key === null || !month) return;
    let cancelled = false;
    apiFetch<InventoryMonthDetailResponse>(
      `${INVENTORY_COST_CLOSING_API}/months/${month}?page=${page}&limit=${limit}`,
      { defaultErrorMessage: "締めた月の明細の取得に失敗しました" },
    )
      .then((detail) => {
        if (!cancelled) setResult({ key, detail, error: "" });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setResult({ key, detail: null, error: err instanceof Error ? err.message : "締めた月の明細の取得に失敗しました" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [key, month, page, limit]);

  const current = result !== null && result.key === key ? result : null;
  return {
    detail: current?.detail ?? null,
    loading: key !== null && current === null,
    error: current?.error ?? "",
    page,
    setPage,
    limit,
    setLimit,
  };
}
