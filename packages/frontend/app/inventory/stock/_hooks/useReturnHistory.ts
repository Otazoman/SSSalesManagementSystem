"use client";

import { useState } from "react";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { ReturnRecord, LocationRecord, WarehouseRecord } from "../_types";
import { UserOption } from "./useInventoryHistory";
import {
  LOCATIONS_URL,
  USERS_URL,
  WAREHOUSES_URL,
  useMasterRead,
} from "../../_data/inventory-swr";

const NO_USERS: UserOption[] = [];
const NO_LOCATIONS: LocationRecord[] = [];
const NO_WAREHOUSES: WarehouseRecord[] = [];

/**
 * 返品履歴タブ: ステータス・方向・日付・作成者・品目・ロケーション・倉庫での絞り込み、
 * ページネーションを管理する。棚卸(useAuditHistory)と同様、返品も単一行のレコードのため
 * 明細展開フェッチは不要
 */
export function useReturnHistory(enabled: boolean) {
  const [status, setStatus] = useState("");
  const [direction, setDirection] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [createdBy, setCreatedBy] = useState("");
  // K-2-e: 品目・ロケーション・倉庫による検索
  const [itemId, setItemId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  // 検索条件の選択肢(マスタ)。取れなくても履歴表示は継続する(エラーは表示しない)
  const { data: userData, error: usersError, mutate: mutateUsers } = useMasterRead<UserOption[]>(USERS_URL);
  const { data: locationData, error: locationsError, mutate: mutateLocations } = useMasterRead<LocationRecord[]>(LOCATIONS_URL);
  const { data: warehouseData, error: warehousesError, mutate: mutateWarehouses } = useMasterRead<WarehouseRecord[]>(WAREHOUSES_URL);
  const masterLoadFailures = useMasterLoadErrors([
    { label: "ユーザーマスタ", error: usersError, retry: mutateUsers },
    { label: "ロケーションマスタ", error: locationsError, retry: mutateLocations },
    { label: "倉庫マスタ", error: warehousesError, retry: mutateWarehouses },
  ]);
  const users = userData ?? NO_USERS;
  const locations = locationData ?? NO_LOCATIONS;
  const warehouses = warehouseData ?? NO_WAREHOUSES;

  const baseUrl = "/api/stock-returns";
  const searchParams = new URLSearchParams();
  if (status) searchParams.set("status", status);
  if (direction) searchParams.set("direction", direction);
  if (dateFrom) searchParams.set("startDate", dateFrom);
  if (dateTo) searchParams.set("endDate", dateTo);
  if (createdBy) searchParams.set("createdBy", createdBy);
  if (itemId) searchParams.set("itemId", itemId);
  if (locationId) searchParams.set("locationId", locationId);
  if (warehouseId) searchParams.set("warehouseId", warehouseId);
  const queryString = searchParams.toString();

  const {
    items: returns,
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
  } = usePaginatedList<ReturnRecord>(`${baseUrl}${queryString ? `?${queryString}` : ""}`, {
    enabled,
  });

  const clearFilters = () => {
    setStatus("");
    setDirection("");
    setDateFrom("");
    setDateTo("");
    setCreatedBy("");
    setItemId("");
    setLocationId("");
    setWarehouseId("");
  };

  return {
    masterLoadFailures,
    status,
    setStatus,
    direction,
    setDirection,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    createdBy,
    setCreatedBy,
    itemId,
    setItemId,
    locationId,
    setLocationId,
    warehouseId,
    setWarehouseId,
    locations,
    warehouses,
    users,
    clearFilters,
    baseUrl,
    csvDownloadUrl: `${baseUrl}/csv-download${queryString ? `?${queryString}` : ""}`,
    returns,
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
