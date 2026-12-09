"use client";

import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import type { InventoryMonthDetailResponse } from "shared/accounting/inventory-cost-closing";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { INVENTORY_COST_CLOSING_API } from "./useInventoryCostClosing";

export const MONTH_DETAIL_LIMIT_OPTIONS = [20, 50, 100];

const fetchMonthDetail = (url: string) =>
  apiFetch<InventoryMonthDetailResponse>(url, { defaultErrorMessage: "締めた月の明細の取得に失敗しました" });

/**
 * 選んだ締めた月の明細(品目ごと・ページング)。月が無い時は読まない。
 * refreshKey を変えると、同じ月でも読み直す(締め・締め直しの後に使う)。
 * 月を変えたら先頭のページに戻る(ページの状態を月と一緒に持つので、リセットの処理は要らない)。
 */
export function useMonthDetail(month: string | null, enabled: boolean, refreshKey: number) {
  const [pageState, setPageState] = useState<{ month: string | null; page: number }>({ month: null, page: 1 });
  const [limit, setLimit] = useState(MONTH_DETAIL_LIMIT_OPTIONS[1]);

  const page = pageState.month === month ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ month, page: next });
  const url = enabled && month ? `${INVENTORY_COST_CLOSING_API}/months/${month}?page=${page}&limit=${limit}` : null;
  const { data, error, mutate } = useSWR<InventoryMonthDetailResponse>(url, fetchMonthDetail, DOCUMENT_SWR_OPTIONS);

  // refreshKey が変わった時だけ読み直す(初回の表示では読み直さない)
  const lastRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (lastRefreshKey.current === refreshKey) return;
    lastRefreshKey.current = refreshKey;
    if (url !== null) void mutate();
  }, [refreshKey, url, mutate]);

  const failed = url !== null && error !== undefined;
  return {
    detail: failed ? null : (data ?? null),
    loading: url !== null && !failed && data === undefined,
    error: error instanceof Error ? error.message : "",
    page,
    setPage,
    limit,
    setLimit,
  };
}
