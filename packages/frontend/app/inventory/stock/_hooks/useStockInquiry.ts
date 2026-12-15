"use client";

import { useState } from "react";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { StockRecord, WarehouseRecord } from "../_types";
import { WAREHOUSES_URL, useMasterRead } from "../../_data/inventory-swr";

const NO_WAREHOUSES: WarehouseRecord[] = [];

/**
 * 在庫照会タブ: 倉庫/ロケーション/商品/品質区分での絞り込みとページネーションを管理する。
 * ロケーションは選んだ倉庫の中からだけ候補検索で選ぶ(倉庫が空の間は選べない。PERF-15)。
 */
export function useStockInquiry(enabled: boolean) {
  // マスタは画面を開いた時に1回読む(SWR の MASTER: 5分間は読み直さない)
  const { data: warehouseData, error: warehouseError, mutate: mutateWarehouse } = useMasterRead<WarehouseRecord[]>(
    enabled ? WAREHOUSES_URL : null,
  );
  const warehouses = warehouseData ?? NO_WAREHOUSES;
  // 品目・ロケーションは候補検索で選ぶため、ここでは読まない(PERF-13・PERF-15)。読めなかったマスタは画面の通知に出す
  const masterLoadFailures = useMasterLoadErrors([
    { label: "倉庫マスタ", error: warehouseError, retry: mutateWarehouse },
  ]);

  const [warehouseId, setWarehouseIdState] = useState("");
  const [locationId, setLocationId] = useState("");
  const [itemId, setItemId] = useState("");
  const [qualityStatus, setQualityStatus] = useState("");

  // 倉庫が変わったら、選んでいたロケーションを外す(ロケーションは選んだ倉庫の中から選ぶ)
  const setWarehouseId = (nextWarehouseId: string) => {
    setWarehouseIdState(nextWarehouseId);
    if (nextWarehouseId !== warehouseId) setLocationId("");
  };

  const searchParams = new URLSearchParams();
  if (warehouseId) searchParams.set("warehouseId", warehouseId);
  if (locationId) searchParams.set("locationId", locationId);
  if (itemId) searchParams.set("itemId", itemId);
  if (qualityStatus) searchParams.set("qualityStatus", qualityStatus);
  const queryString = searchParams.toString();

  const {
    items: stocks,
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
  } = usePaginatedList<StockRecord>(`/api/stocks${queryString ? `?${queryString}` : ""}`, {
    enabled,
  });

  const clearFilters = () => {
    setWarehouseIdState("");
    setLocationId("");
    setItemId("");
    setQualityStatus("");
  };

  return {
    warehouses,
    masterLoadFailures,
    warehouseId,
    setWarehouseId,
    locationId,
    setLocationId,
    itemId,
    setItemId,
    qualityStatus,
    setQualityStatus,
    clearFilters,
    stocks,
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
