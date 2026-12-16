"use client";

import { useState } from "react";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { useOnDemandData } from "../../../_shared/data/use-on-demand-data";
import { useMasterRead } from "../../_data/inventory-swr";
import {
  ReceiptHeaderRecord,
  ReceiptItemRecord,
  ShipmentHeaderRecord,
  ShipmentItemRecord,
  WarehouseRecord,
} from "../_types";

export type HistoryType = "receipt" | "shipment";

const NO_WAREHOUSES: WarehouseRecord[] = [];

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
  // 検索条件の選択肢(倉庫)。取れなくても履歴表示は継続する(マスタの失敗は通知する)
  // REQ-005: 直送完了の入庫・出庫も履歴に出るため、直送用の倉庫も含める
  const { data: warehouseData, error: warehousesError, mutate: mutateWarehouses } = useMasterRead<WarehouseRecord[]>(
    "/api/warehouses?status=active&includeDirect=true",
  );
  const warehouses = warehouseData ?? NO_WAREHOUSES;
  // 検索条件の選択肢が読めなかった時の通知(履歴の表示は続ける)。ロケーション・ユーザーは候補検索で選ぶ(PERF-15)
  const masterLoadFailures = useMasterLoadErrors([
    { label: "倉庫マスタ", error: warehousesError, retry: mutateWarehouses },
  ]);

  // 倉庫が変わったら、選んでいたロケーションを外す(ロケーションは倉庫の中から選ぶ)
  const setWarehouseId = (nextWarehouseId: string) => {
    setWarehouseIdState(nextWarehouseId);
    if (nextWarehouseId !== warehouseId) setLocationId("");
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
    warehouses,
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
