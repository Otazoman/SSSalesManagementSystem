import { useState, useEffect, useCallback, type Dispatch, type SetStateAction } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { PurchaseOrderRecord } from "../_types";
import { usePaginationSetting } from "../../../_shared/hooks/use-pagination-setting";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";

export function usePurchaseOrderList({
  canRead,
  setError,
}: {
  canRead: boolean;
  setError: Dispatch<SetStateAction<string>>;
}) {
  const [orders, setOrders] = useState<PurchaseOrderRecord[]>([]);
  const [filterStatus, setFilterStatus] = useState("all");
  // 追加要望: コード/件名/仕入先/含まれる商品/作成日(FROM・TO)/自社担当者での絞り込み検索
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
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  // BUG-032: 会社設定の「一覧のページ分割」に従う(仕入計上など他の一覧と同じ作り)
  const { paginationEnabled } = usePaginationSetting();
  const [page, setPageState] = useState(1);
  const [limit, setLimitState] = useState(50);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const syncOrders = useCallback(
    async (
      status: string,
      filters: Record<string, string> = searchFilters,
      overrides?: { page?: number; limit?: number },
    ) => {
      if (!canRead) return;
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
          | PurchaseOrderRecord[]
          | { data: PurchaseOrderRecord[]; pagination: { total: number; totalPages: number } }
        >(`/api/purchase-orders?${params.toString()}`);
        if (Array.isArray(data)) {
          setOrders(data);
          setTotal(data.length);
          setTotalPages(1);
        } else {
          setOrders(data.data);
          setTotal(data.pagination.total);
          setTotalPages(data.pagination.totalPages);
        }
        if (overrides?.page !== undefined) setPageState(overrides.page);
        if (overrides?.limit !== undefined) setLimitState(overrides.limit);
      } catch (err) {
        console.error("発注一覧の取得に失敗しました", err);
      }
    },
    [canRead, sortKeys, searchFilters, paginationEnabled, page, limit],
  );
  // BUG-031: 入力のたびに検索しないよう、少し待ってから検索する
  const debouncedSearchFilters = useDebouncedValue(searchFilters);
  useEffect(() => {
    void syncOrders(filterStatus, debouncedSearchFilters, { page: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRead, filterStatus, sortKeys, debouncedSearchFilters, paginationEnabled]);
  // BUG-101: 一覧の「内容確認」。一覧の行は明細を含まないため、詳細を取得してから参照用パネルに出す
  const [previewOrder, setPreviewOrder] = useState<PurchaseOrderRecord | null>(null);
  const handleOpenPreview = useCallback(async (record: PurchaseOrderRecord) => {
    setError("");
    try {
      setPreviewOrder(
        await apiFetch<PurchaseOrderRecord>(`/api/purchase-orders/${record.id}`, {
          defaultErrorMessage: "発注詳細の取得に失敗しました",
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "発注詳細の取得に失敗しました");
    }
  }, [setError]);
  const setPage = (nextPage: number) =>
    void syncOrders(filterStatus, searchFilters, { page: nextPage });
  const setLimit = (nextLimit: number) =>
    void syncOrders(filterStatus, searchFilters, { limit: nextLimit, page: 1 });

  return {
    paginationEnabled,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    orders,
    previewOrder,
    setPreviewOrder,
    handleOpenPreview,
    sortKeys,
    setSort,
    filterStatus,
    setFilterStatus,
    searchFilters,
    setSearchFilters,
    handleClearSearchFilters,
    selectedOrderIds,
    setSelectedOrderIds,
    syncOrders,
  };
}

export type PurchaseOrderList = ReturnType<typeof usePurchaseOrderList>;
