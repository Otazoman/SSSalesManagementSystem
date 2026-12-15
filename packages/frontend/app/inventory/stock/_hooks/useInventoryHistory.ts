"use client";

import { useState } from "react";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { useOnDemandData } from "../../../_shared/data/use-on-demand-data";
import {
  LOCATIONS_URL,
  USERS_URL,
  useMasterRead,
} from "../../_data/inventory-swr";
import {
  LocationRecord,
  ReceiptHeaderRecord,
  ReceiptItemRecord,
  ShipmentHeaderRecord,
  ShipmentItemRecord,
  WarehouseRecord,
} from "../_types";

export type HistoryType = "receipt" | "shipment";

const NO_USERS: UserOption[] = [];
const NO_WAREHOUSES: WarehouseRecord[] = [];
const NO_LOCATIONS: LocationRecord[] = [];

// 作成者検索をリストボックス選択にするためのユーザー一覧(created_byはemployeeNumberを保存する
// 方式のため、選択肢のvalueもemployeeNumberに合わせる)
export interface UserOption {
  id: string;
  employeeNumber: string;
  name: string;
}

interface ReceiptDetail {
  header: ReceiptHeaderRecord;
  items: ReceiptItemRecord[];
}
interface ShipmentDetail {
  header: ShipmentHeaderRecord;
  items: ShipmentItemRecord[];
}

/**
 * 入出庫履歴タブ: 入庫/出庫の切替、ステータス・日付・作成者での絞り込み、ページネーション、
 * 行クリックでの明細(ロケーション/ロット/数量)展開表示を管理する。
 */
export function useInventoryHistory(
  enabled: boolean,
  initialType: HistoryType = "receipt",
) {
  const [historyType, setHistoryType] = useState<HistoryType>(initialType);
  const [status, setStatus] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [createdBy, setCreatedBy] = useState("");
  const [warehouseId, setWarehouseIdState] = useState("");
  const [locationId, setLocationId] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // 検索条件の選択肢(マスタ)。取れなくても履歴表示は継続する(エラーは表示しない)
  const { data: userData, error: usersError, mutate: mutateUsers } = useMasterRead<UserOption[]>(USERS_URL);
  // REQ-005: 直送完了の入庫・出庫も履歴に出るため、直送用の倉庫も含める
  const { data: warehouseData, error: warehousesError, mutate: mutateWarehouses } = useMasterRead<WarehouseRecord[]>(
    "/api/warehouses?status=active&includeDirect=true",
  );
  const { data: locationData, error: locationsError, mutate: mutateLocations } = useMasterRead<LocationRecord[]>(LOCATIONS_URL);
  const users = userData ?? NO_USERS;
  const warehouses = warehouseData ?? NO_WAREHOUSES;
  const locations = locationData ?? NO_LOCATIONS;
  // 検索条件の選択肢が読めなかった時の通知(履歴の表示は続ける)
  const masterLoadFailures = useMasterLoadErrors([
    { label: "ユーザーマスタ", error: usersError, retry: mutateUsers },
    { label: "倉庫マスタ", error: warehousesError, retry: mutateWarehouses },
    { label: "ロケーションマスタ", error: locationsError, retry: mutateLocations },
  ]);

  // 倉庫を選択している間は、その倉庫に属するロケーションのみへ選択肢を絞る
  const filteredLocations = warehouseId
    ? locations.filter((l) => l.warehouseId === warehouseId)
    : locations;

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

  const baseUrl = historyType === "receipt" ? "/api/stock-receipts" : "/api/stock-shipments";
  // 展開した履歴の詳細。展開した時に読み、一度読んだものは使い回す(従来の詳細キャッシュと同じ)
  const detailRead = useOnDemandData<ReceiptDetail | ShipmentDetail>(
    expandedId ? `${baseUrl}/${expandedId}` : null,
    {
      defaultErrorMessage: "詳細の取得に失敗しました",
      reuseCache: true,
    },
  );
  // 画面へ返す形(展開中の1件の詳細・読み込み中・失敗の文言)は従来と同じ
  const detailCache: Record<string, ReceiptDetail | ShipmentDetail> =
    expandedId && detailRead.data ? { [expandedId]: detailRead.data } : {};
  const detailLoading = detailRead.loading;
  const detailError =
    expandedId && detailRead.error !== undefined
      ? detailRead.error instanceof Error
        ? detailRead.error.message
        : "詳細の取得に失敗しました"
      : "";
  const searchParams = new URLSearchParams();
  if (status) searchParams.set("status", status);
  if (dateFrom) searchParams.set("startDate", dateFrom);
  if (dateTo) searchParams.set("endDate", dateTo);
  if (createdBy) searchParams.set("createdBy", createdBy);
  if (warehouseId) searchParams.set("warehouseId", warehouseId);
  if (locationId) searchParams.set("locationId", locationId);
  if (partnerId) searchParams.set("partnerId", partnerId);
  const queryString = searchParams.toString();

  const {
    items: headers,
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
  } = usePaginatedList<ReceiptHeaderRecord | ShipmentHeaderRecord>(
    `${baseUrl}${queryString ? `?${queryString}` : ""}`,
    { enabled },
  );

  const changeHistoryType = (next: HistoryType) => {
    setHistoryType(next);
    setExpandedId(null);
    setPage(1);
  };

  const clearFilters = () => {
    setStatus("");
    setDateFrom("");
    setDateTo("");
    setCreatedBy("");
    setWarehouseIdState("");
    setLocationId("");
    setPartnerId("");
  };

  // 行を開く・閉じる。開いた時の詳細の読み込みは detailRead(SWR)が行う
  const toggleExpand = (id: string) => {
    if (expandedId === id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(id);
  };

  return {
    historyType,
    setHistoryType: changeHistoryType,
    masterLoadFailures,
    status,
    setStatus,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    createdBy,
    setCreatedBy,
    warehouseId,
    setWarehouseId,
    locationId,
    setLocationId,
    partnerId,
    setPartnerId,
    users,
    warehouses,
    locations: filteredLocations,
    clearFilters,
    baseUrl,
    /** 適用中の絞り込みの一覧URL(条件に合う全件の選択に使う。ページ・件数は付けない) */
    listUrl: `${baseUrl}${queryString ? `?${queryString}` : ""}`,
    csvDownloadUrl: `${baseUrl}/csv-download${queryString ? `?${queryString}` : ""}`,
    headers,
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
    expandedId,
    toggleExpand,
    detailCache,
    detailError,
    detailLoading,
  };
}
