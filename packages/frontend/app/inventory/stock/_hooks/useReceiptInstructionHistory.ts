"use client";

import { useState } from "react";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { ReceiptInstructionHeaderRecord } from "../_types";

// Item6 Phase6-4: 入荷指示一覧タブ。useShipmentInstructionHistoryと対称
export function useReceiptInstructionHistory(enabled: boolean) {
  const [status, setStatus] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [createdBy, setCreatedBy] = useState("");
  // 作成者は候補検索で選ぶ(PERF-15)。ユーザーの全件は読まない

  const baseUrl = "/api/receipt-instructions";
  const searchParams = new URLSearchParams();
  if (status) searchParams.set("status", status);
  if (dateFrom) searchParams.set("startDate", dateFrom);
  if (dateTo) searchParams.set("endDate", dateTo);
  if (createdBy) searchParams.set("createdBy", createdBy);
  const queryString = searchParams.toString();

  const {
    items: instructions,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    loading,
    refetch,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
  } = usePaginatedList<ReceiptInstructionHeaderRecord>(
    `${baseUrl}${queryString ? `?${queryString}` : ""}`,
    { enabled },
  );

  const clearFilters = () => {
    setStatus("");
    setDateFrom("");
    setDateTo("");
    setCreatedBy("");
  };

  return {
    status,
    setStatus,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    createdBy,
    setCreatedBy,
    clearFilters,
    baseUrl,
    /** 適用中の絞り込みの一覧URL(条件に合う全件の選択に使う。ページ・件数は付けない) */
    listUrl: `${baseUrl}${queryString ? `?${queryString}` : ""}`,
    csvDownloadUrl: `${baseUrl}/csv-download${queryString ? `?${queryString}` : ""}`,
    instructions,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    loading,
    refetch,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
  };
}
