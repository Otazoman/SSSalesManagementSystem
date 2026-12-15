"use client";

import { useState } from "react";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import {
  USERS_URL,
  useMasterRead,
} from "../../_data/inventory-swr";
import { ShipmentInstructionHeaderRecord } from "../_types";
import { UserOption } from "./useInventoryHistory";

const NO_USERS: UserOption[] = [];

// Item6 Phase6-4: 出荷指示一覧タブ。ステータス・日付・作成者での絞り込み、ページネーションを管理する。
// 廃棄履歴(useDisposalHistory)と同様のパターン
export function useShipmentInstructionHistory(enabled: boolean) {
  const [status, setStatus] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [createdBy, setCreatedBy] = useState("");
  // 作成者リストボックスの候補(マスタ)。取れなくても履歴表示は継続する(エラーは表示しない)
  const { data: userData, error: usersError, mutate: mutateUsers } = useMasterRead<UserOption[]>(USERS_URL);
  const masterLoadFailures = useMasterLoadErrors([
    { label: "ユーザーマスタ", error: usersError, retry: mutateUsers },
  ]);
  const users = userData ?? NO_USERS;

  const baseUrl = "/api/shipment-instructions";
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
  } = usePaginatedList<ShipmentInstructionHeaderRecord>(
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
    masterLoadFailures,
    status,
    setStatus,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    createdBy,
    setCreatedBy,
    users,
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
