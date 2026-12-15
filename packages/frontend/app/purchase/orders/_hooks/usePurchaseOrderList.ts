import { useState, useEffect, useCallback, type Dispatch, type SetStateAction } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { usePermissionContext } from "../../../_shared/app/permission-context";
import { applyStaffFilter, staffFilterDefault } from "../../../_shared/staff-filter";
import { PurchaseOrderRecord } from "../_types";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import { useListSelection } from "../../../_shared/hooks/use-list-selection";
import { useSelectAllMatching } from "../../../_shared/hooks/use-select-all-matching";
import {
  buildCsvUrlOfFilters,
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
  // REQ-038: 担当者(personEmployeeNumber)が未指定(キーなし)の時は既定値(ログイン中の社員。管理者は空)
  const { user: currentUser } = usePermissionContext();
  const staffDefault = staffFilterDefault(currentUser);
  // 追加要望: コード/件名/仕入先/含まれる商品/作成日(FROM・TO)/自社担当者での絞り込み検索
  const [searchFilters, setSearchFilters] = useState<Record<string, string>>({});
  const handleClearSearchFilters = useCallback(() => setSearchFilters({}), []);

  // BUG-032: 一覧は常にページ分割する(PERF-12: 会社設定による切り替えは廃止)(仕入計上など他の一覧と同じ作り)
  // 一覧の読み込み(SWR)。ヘッダクリックソート(追加要望D・J-1-a)もこの中で持つ
  const list = usePurchaseDocumentList<
    { status: string; filters: Record<string, string> },
    PurchaseOrderRecord
  >({
    enabled: canRead,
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
    ) => {
      // ユーザー未確定の間は読まない(最初の依頼から既定値付きで読むため)
      if (staffDefault === null) return Promise.resolve();
      return requestList(
        { status, filters: applyStaffFilter(filters, "personEmployeeNumber", staffDefault) },
        overrides,
      );
    },
    [requestList, searchFilters, staffDefault],
  );
  // BUG-031: 入力のたびに検索しないよう、少し待ってから検索する
  const debouncedSearchFilters = useDebouncedValue(searchFilters);
  useEffect(() => {
    void syncOrders(filterStatus, debouncedSearchFilters, { page: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterStatus, debouncedSearchFilters, staffDefault]);
  // 一括メール送信の選択(ページをまたいで保持)。適用中の検索条件が変わったら解除する。承認済みの発注のみ選択可
  const orderSelection = useListSelection<PurchaseOrderRecord>({
    getId: (o) => o.id,
    resetKey: JSON.stringify({ status: filterStatus, filters: debouncedSearchFilters }),
    isSelectable: (o) => o.status === "APPROVED",
  });
  const selectedOrderIds = orderSelection.selectedIds;
  // PERF-12: 条件に合う全件を選択(適用中の条件の一覧URL。ページ・並び順は付けない。上限超過は 400 の案内を表示)
  const selectAllListUrl = buildCsvUrlOfFilters("/api/purchase-orders", buildPurchaseOrderListUrl, list.lastFilters);
  const orderSelectAll = useSelectAllMatching<PurchaseOrderRecord>({
    selectAllPath: "/api/purchase-orders/select-all",
    listUrl: canRead ? selectAllListUrl : null,
    addRows: orderSelection.addRows,
  });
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
  // PERF-14: CSV は適用中の検索条件(lastFilters)で絞る(ページ・件数・並び順は付けない)
  const csvUrl = buildCsvUrlOfFilters("/api/purchase-orders/csv-download", buildPurchaseOrderListUrl, list.lastFilters);

  return {
    csvUrl,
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
    orderSelection,
    orderSelectAll,
    syncOrders,
  };
}

export type PurchaseOrderList = ReturnType<typeof usePurchaseOrderList>;
