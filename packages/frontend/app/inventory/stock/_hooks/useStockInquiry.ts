"use client";

import { useState } from "react";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { LocationRecord, ProductRecord, StockRecord, WarehouseRecord } from "../_types";
import {
  LOCATIONS_URL,
  PRODUCTS_URL,
  WAREHOUSES_URL,
  errorMessage,
  useMasterRead,
} from "../../_data/inventory-swr";

const NO_WAREHOUSES: WarehouseRecord[] = [];
const NO_LOCATIONS: LocationRecord[] = [];
const NO_PRODUCTS: ProductRecord[] = [];

/**
 * 在庫照会タブ: 倉庫/ロケーション/商品/品質区分での絞り込み(マスタから選択式)とページネーションを管理する。
 */
export function useStockInquiry(paginationEnabled: boolean, enabled: boolean) {
  // マスタは画面を開いた時に1回読む(SWR の MASTER: 5分間は読み直さない)
  const { data: warehouseData, error: warehouseError } = useMasterRead<WarehouseRecord[]>(
    enabled ? WAREHOUSES_URL : null,
  );
  const { data: locationData, error: locationError } = useMasterRead<LocationRecord[]>(
    enabled ? LOCATIONS_URL : null,
  );
  const { data: productData, error: productError } = useMasterRead<ProductRecord[]>(
    enabled ? PRODUCTS_URL : null,
  );
  const warehouses = warehouseData ?? NO_WAREHOUSES;
  const locations = locationData ?? NO_LOCATIONS;
  const products = productData ?? NO_PRODUCTS;
  const masterError = errorMessage(
    warehouseError ?? locationError ?? productError,
    "マスタ情報の取得に失敗しました",
  );

  const [warehouseId, setWarehouseIdState] = useState("");
  const [locationId, setLocationId] = useState("");
  const [itemId, setItemId] = useState("");
  const [qualityStatus, setQualityStatus] = useState("");

  // 倉庫を選択している間は、その倉庫に属するロケーションのみへ選択肢を絞る
  const filteredLocations = warehouseId
    ? locations.filter((l) => l.warehouseId === warehouseId)
    : locations;

  // 倉庫の選択が変わった時、選択中のロケーションがその倉庫に属さなくなったらクリアする。
  // (setStateをイベントハンドラ内で行う。useEffectでの反応的なクリアはしない)
  const setWarehouseId = (nextWarehouseId: string) => {
    setWarehouseIdState(nextWarehouseId);
    if (
      locationId &&
      nextWarehouseId &&
      !locations.some((l) => l.id === locationId && l.warehouseId === nextWarehouseId)
    ) {
      setLocationId("");
    }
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
    paginationEnabled,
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
    locations: filteredLocations,
    products,
    masterError,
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
