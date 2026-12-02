import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { PurchaseRequisitionRecord } from "../_types";
import { usePaginationSetting } from "../../../_shared/hooks/use-pagination-setting";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";

// 購買申請の一覧: 検索(フィルタ・状態)・ヘッダクリックソート・ページ分割・一覧の取得
export function usePurchaseRequisitionList({
  canRead,
  permsLoading,
}: {
  canRead: boolean;
  permsLoading: boolean;
}) {
  const [requisitions, setRequisitions] = useState<PurchaseRequisitionRecord[]>([]);
  const [filterStatus, setFilterStatus] = useState("all");
  // 追加要望: コード/件名/仕入先/含まれる商品/作成日(FROM・TO)/自社担当者での絞り込み検索
  // (billing/paymentのfilters(Record<string,string>)と同じ方針)
  const [searchFilters, setSearchFilters] = useState<Record<string, string>>({});
  const handleClearSearchFilters = useCallback(() => setSearchFilters({}), []);

  // ヘッダクリックソート(追加要望D)。追加要望J-1-a(複合ソート): Shift+クリック(additive)で
  // 複数キーを追加できるよう、`_shared/hooks/use-paginated-list.ts`と同じ設計(キー配列)に合わせる
  const [sortKeys, setSortKeys] = useState<{ key: string; direction: "asc" | "desc" }[]>([]);
  const setSort = useCallback((key: string, additive = false) => {
    setSortKeys((prev) => {
      if (additive) {
        const index = prev.findIndex((s) => s.key === key);
        if (index === -1) return [...prev, { key, direction: "asc" }];
        return prev.map((s, i) =>
          i === index ? { key, direction: s.direction === "asc" ? "desc" : "asc" } : s,
        );
      }
      const isOnlyKey = prev.length === 1 && prev[0].key === key;
      return isOnlyKey
        ? [{ key, direction: prev[0].direction === "asc" ? "desc" : "asc" }]
        : [{ key, direction: "asc" }];
    });
  }, []);

  // BUG-032: 会社設定の「一覧のページ分割」に従う(仕入計上など他の一覧と同じ作り)
  const { paginationEnabled } = usePaginationSetting();
  const [page, setPageState] = useState(1);
  const [limit, setLimitState] = useState(50);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const syncRequisitions = useCallback(
    async (
      status: string,
      filters: Record<string, string> = searchFilters,
      overrides?: { page?: number; limit?: number },
    ) => {
      if (permsLoading || !canRead) return;
      try {
        const params = new URLSearchParams();
        if (status && status !== "all") params.append("status", status);
        Object.entries(filters).forEach(([key, value]) => {
          if (value) params.append(key, value);
        });
        if (sortKeys.length > 0) {
          params.append("sortBy", sortKeys.map((s) => s.key).join(","));
          params.append("sortOrder", sortKeys.map((s) => s.direction).join(","));
        }
        const effectivePage = overrides?.page ?? page;
        const effectiveLimit = overrides?.limit ?? limit;
        if (paginationEnabled) {
          params.append("page", String(effectivePage));
          params.append("limit", String(effectiveLimit));
        }
        const data = await apiFetch<
          | PurchaseRequisitionRecord[]
          | { data: PurchaseRequisitionRecord[]; pagination: { total: number; totalPages: number } }
        >(
          `/api/purchase-requisitions?${params.toString()}`,
        );
        if (Array.isArray(data)) {
          setRequisitions(data);
          setTotal(data.length);
          setTotalPages(1);
        } else {
          setRequisitions(data.data);
          setTotal(data.pagination.total);
          setTotalPages(data.pagination.totalPages);
        }
        if (overrides?.page !== undefined) setPageState(overrides.page);
        if (overrides?.limit !== undefined) setLimitState(overrides.limit);
      } catch (err) {
        console.error("購買申請一覧の取得に失敗しました", err);
      }
    },
    [permsLoading, canRead, sortKeys, searchFilters, paginationEnabled, page, limit],
  );

  // BUG-031: 入力のたびに検索しないよう、少し待ってから検索する
  const debouncedSearchFilters = useDebouncedValue(searchFilters);
  useEffect(() => {
    void syncRequisitions(filterStatus, debouncedSearchFilters, { page: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permsLoading, canRead, filterStatus, sortKeys, debouncedSearchFilters, paginationEnabled]);

  const setPage = (nextPage: number) =>
    void syncRequisitions(filterStatus, searchFilters, { page: nextPage });
  const setLimit = (nextLimit: number) =>
    void syncRequisitions(filterStatus, searchFilters, { limit: nextLimit, page: 1 });

  return {
    requisitions,
    paginationEnabled,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    sortKeys,
    setSort,
    filterStatus,
    setFilterStatus,
    searchFilters,
    setSearchFilters,
    handleClearSearchFilters,
    syncRequisitions,
  };
}
