"use client";

import { useState } from "react";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { AuditRecord } from "../_types";
import { WarehouseRecord } from "../../stock/_types";
import { WAREHOUSES_URL, useMasterRead } from "../../_data/inventory-swr";

const NO_WAREHOUSES: WarehouseRecord[] = [];

/**
 * 棚卸履歴タブ: ステータス・日付・作成者・品目・ロケーションでの絞り込み、ページネーションを管理する。
 * 入出庫履歴(useInventoryHistory)と異なり、棚卸はヘッダー+明細ではなく単一行のレコードのため、
 * 行クリックでの明細展開フェッチ(detailCache等)は不要(一覧の行自体が全項目を持つ)
 */
export function useAuditHistory(enabled: boolean) {
  const [status, setStatus] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [createdBy, setCreatedBy] = useState("");
  // 追加要望J-2-j: 品目・ロケーションによる検索
  const [itemId, setItemId] = useState("");
  // PERF-15: 倉庫で絞り、ロケーションはその倉庫の中から候補検索で選ぶ(ロケーションの全件は読まない)
  const [warehouseId, setWarehouseIdState] = useState("");
  const [locationId, setLocationId] = useState("");
  // 検索条件の選択肢(倉庫)。取れなくても履歴表示は継続する(マスタの失敗は通知する)
  const { data: warehouseData, error: warehousesError, mutate: mutateWarehouses } = useMasterRead<WarehouseRecord[]>(WAREHOUSES_URL);
  const warehouses = warehouseData ?? NO_WAREHOUSES;
  const masterLoadFailures = useMasterLoadErrors([
    { label: "倉庫マスタ", error: warehousesError, retry: mutateWarehouses },
  ]);
  // 倉庫が変わったら、選んでいたロケーションを外す
  const setWarehouseId = (nextWarehouseId: string) => {
    setWarehouseIdState(nextWarehouseId);
    if (nextWarehouseId !== warehouseId) setLocationId("");
  };

  const baseUrl = "/api/stock-audits";
  const searchParams = new URLSearchParams();
  if (status) searchParams.set("status", status);
  if (dateFrom) searchParams.set("startDate", dateFrom);
  if (dateTo) searchParams.set("endDate", dateTo);
  if (createdBy) searchParams.set("createdBy", createdBy);
  if (itemId) searchParams.set("itemId", itemId);
  if (warehouseId) searchParams.set("warehouseId", warehouseId);
  if (locationId) searchParams.set("locationId", locationId);
  const queryString = searchParams.toString();

  const {
    items: audits,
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
  } = usePaginatedList<AuditRecord>(`${baseUrl}${queryString ? `?${queryString}` : ""}`, {
    enabled,
  });

  const clearFilters = () => {
    setStatus("");
    setDateFrom("");
    setDateTo("");
    setCreatedBy("");
    setItemId("");
    setWarehouseIdState("");
    setLocationId("");
  };

  return {
    status,
    setStatus,
    masterLoadFailures,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    createdBy,
    setCreatedBy,
    itemId,
    setItemId,
    warehouseId,
    setWarehouseId,
    warehouses,
    locationId,
    setLocationId,
    clearFilters,
    baseUrl,
    csvDownloadUrl: `${baseUrl}/csv-download${queryString ? `?${queryString}` : ""}`,
    audits,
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
