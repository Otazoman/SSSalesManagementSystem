import { useState, useEffect, useCallback, type Dispatch, type SetStateAction } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { PurchaseOrderRecord } from "../_types";
import { usePaginationSetting } from "../../../_shared/hooks/use-pagination-setting";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import {
  buildStatusListUrlBuilder,
  usePurchaseDocumentList,
} from "../../_shared/use-purchase-document-list";

const buildPurchaseOrderListUrl = buildStatusListUrlBuilder("/api/purchase-orders");

export function usePurchaseOrderList({
  canRead,
  setError,
}: {
  canRead: boolean;
  setError: Dispatch<SetStateAction<string>>;
}) {
  const [filterStatus, setFilterStatus] = useState("all");
  // 追加要望: コード/件名/仕入先/含まれる商品/作成日(FROM・TO)/自社担当者での絞り込み検索
  const [searchFilters, setSearchFilters] = useState<Record<string, string>>({});
  const handleClearSearchFilters = useCallback(() => setSearchFilters({}), []);

  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  // BUG-032: 会社設定の「一覧のページ分割」に従う(仕入計上など他の一覧と同じ作り)
  const { paginationEnabled } = usePaginationSetting();
  // 一覧の読み込み(SWR)。ヘッダクリックソート(追加要望D・J-1-a)もこの中で持つ
  const list = usePurchaseDocumentList<
    { status: string; filters: Record<string, string> },
    PurchaseOrderRecord
  >({
    enabled: canRead,
    paginationEnabled,
    initialFilters: { status: "all", filters: {} },
    buildUrl: buildPurchaseOrderListUrl,
    sortResetsPage: true,
    errorLabel: "発注一覧の取得に失敗しました",
  });
  const { requestList } = list;
  // 従来の sync 関数(呼び出し元は保存・CSV後に syncOrders(filterStatus) で今の条件を読み直す)
  const syncOrders = useCallback(
    (
      status: string,
      filters: Record<string, string> = searchFilters,
      overrides?: { page?: number; limit?: number },
    ) => requestList({ status, filters }, overrides),
    [requestList, searchFilters],
  );
  // BUG-031: 入力のたびに検索しないよう、少し待ってから検索する
  const debouncedSearchFilters = useDebouncedValue(searchFilters);
  useEffect(() => {
    void syncOrders(filterStatus, debouncedSearchFilters, { page: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterStatus, debouncedSearchFilters]);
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
    page: list.page,
    setPage,
    limit: list.limit,
    setLimit,
    total: list.total,
    totalPages: list.totalPages,
    orders: list.records,
    previewOrder,
    setPreviewOrder,
    handleOpenPreview,
    sortKeys: list.sortKeys,
    setSort: list.setSort,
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
