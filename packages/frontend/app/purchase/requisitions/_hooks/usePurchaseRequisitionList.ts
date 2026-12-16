import { useState, useEffect, useCallback } from "react";
import type { PurchaseRequisitionRecord } from "../_types";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import { usePermissionContext } from "../../../_shared/app/permission-context";
import { applyStaffFilter, staffFilterDefault } from "../../../_shared/staff-filter";
import {
  buildCsvUrlOfFilters,
  buildStatusListUrlBuilder,
  usePurchaseDocumentList,
} from "../../_shared/use-purchase-document-list";

const buildPurchaseRequisitionListUrl = buildStatusListUrlBuilder("/api/purchase-requisitions");

// 購買申請の一覧: 検索(フィルタ・状態)・ヘッダクリックソート・ページ分割・一覧の取得
export function usePurchaseRequisitionList({
  canRead,
  permsLoading,
}: {
  canRead: boolean;
  permsLoading: boolean;
}) {
  const [filterStatus, setFilterStatus] = useState("all");
  // REQ-038: 担当者(applicantId)が未指定(キーなし)の時は既定値(ログイン中の社員。管理者は空)
  const { user: currentUser } = usePermissionContext();
  const staffDefault = staffFilterDefault(currentUser);
  // 追加要望: コード/件名/仕入先/含まれる商品/作成日(FROM・TO)/自社担当者での絞り込み検索
  // (billing/paymentのfilters(Record<string,string>)と同じ方針)
  const [searchFilters, setSearchFilters] = useState<Record<string, string>>({});
  const handleClearSearchFilters = useCallback(() => setSearchFilters({}), []);

  // BUG-032: 一覧は常にページ分割する(PERF-12: 会社設定による切り替えは廃止)(仕入計上など他の一覧と同じ作り)
  // 一覧の読み込み(SWR)。ヘッダクリックソート(追加要望D・J-1-a)もこの中で持つ
  const list = usePurchaseDocumentList<
    { status: string; filters: Record<string, string> },
    PurchaseRequisitionRecord
  >({
    enabled: !permsLoading && canRead,
    initialFilters: { status: "all", filters: {} },
    buildUrl: buildPurchaseRequisitionListUrl,
    sortResetsPage: true,
    errorLabel: "購買申請一覧の取得に失敗しました",
  });
  const { requestList } = list;

  const syncRequisitions = useCallback(
    (
      status: string,
      filters: Record<string, string> = searchFilters,
      overrides?: { page?: number; limit?: number },
    ) => {
      // ユーザー未確定の間は読まない(最初の依頼から既定値付きで読むため)
      if (staffDefault === null) return Promise.resolve();
      return requestList(
        { status, filters: applyStaffFilter(filters, "applicantId", staffDefault) },
        overrides,
      );
    },
    [requestList, searchFilters, staffDefault],
  );

  // BUG-031: 入力のたびに検索しないよう、少し待ってから検索する
  const debouncedSearchFilters = useDebouncedValue(searchFilters);
  useEffect(() => {
    void syncRequisitions(filterStatus, debouncedSearchFilters, { page: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterStatus, debouncedSearchFilters, staffDefault]);

  const setPage = (nextPage: number) =>
    void syncRequisitions(filterStatus, searchFilters, { page: nextPage });
  const setLimit = (nextLimit: number) =>
    void syncRequisitions(filterStatus, searchFilters, { limit: nextLimit, page: 1 });

  // PERF-14: CSV は適用中の検索条件(lastFilters)で絞る(ページ・件数・並び順は付けない)
  const csvUrl = buildCsvUrlOfFilters("/api/purchase-requisitions/csv-download", buildPurchaseRequisitionListUrl, list.lastFilters);

  return {
    csvUrl,
    requisitions: list.records,
    page: list.page,
    setPage,
    limit: list.limit,
    setLimit,
    total: list.total,
    totalPages: list.totalPages,
    sortKeys: list.sortKeys,
    setSort: list.setSort,
    filterStatus,
    setFilterStatus,
    searchFilters,
    setSearchFilters,
    handleClearSearchFilters,
    syncRequisitions,
  };
}
