"use client";

// ロケーションを候補検索で選ぶ欄(MasterSearchSelect のロケーション版)。
// 候補は GET /api/locations の keyword 検索(倉庫の中のロケーションだけ。有効が既定)。
// 倉庫(warehouseId)が空の時は欄を無効にし、倉庫を選ぶよう出す(候補も名前も読まない)。
// 表示名は「名前(コード)」(MoveToStockSection の「名前(id)」と同じ形)。
import { MasterSearchSelect, MASTER_SEARCH_LIMIT, type MasterSearchSelectProps } from "./MasterSearchSelect";
import type { LocationListRow } from "../types/master-rows";
import { LOCATION_BY_IDS_PATH } from "../hooks/use-master-names";

/** 候補の状態: "active"(有効のみ・既定) または "all"(すべての状態) */
export type LocationSearchStatus = "active" | "all";

/** 倉庫が空の時に欄に出す文言 */
export const LOCATION_SEARCH_NO_WAREHOUSE_PLACEHOLDER = "先に倉庫を選んでください";

export type LocationSearchSelectProps = Omit<
  MasterSearchSelectProps<LocationListRow>,
  "searchUrl" | "byIdsBaseUrl" | "getId" | "getLabel" | "isCandidate"
> & {
  /** 候補を絞る倉庫の ID(必須。空の時は欄を無効にする) */
  warehouseId: string;
  /** 候補の状態(既定は有効のみ) */
  status?: LocationSearchStatus;
};

/** 表示名: 「名前(コード)」 */
export function locationLabel(row: LocationListRow): string {
  return `${row.name}(${row.id})`;
}

/** 候補の一覧の URL(page は 1 始まり。keyword が空なら絞り込まない。並びは id 昇順) */
export function locationSearchUrl(
  warehouseId: string,
  keyword: string,
  status: LocationSearchStatus = "active",
  page: number = 1,
): string {
  const params = new URLSearchParams({
    keyword,
    warehouseId,
    status,
    page: String(page),
    limit: String(MASTER_SEARCH_LIMIT),
    sortBy: "id",
    sortOrder: "asc",
  });
  return `/api/locations?${params.toString()}`;
}

export function LocationSearchSelect({ warehouseId, status = "active", disabled = false, placeholder, ...rest }: LocationSearchSelectProps) {
  const noWarehouse = warehouseId === "";
  return (
    <MasterSearchSelect<LocationListRow>
      {...rest}
      disabled={disabled || noWarehouse}
      placeholder={noWarehouse ? LOCATION_SEARCH_NO_WAREHOUSE_PLACEHOLDER : placeholder}
      getId={(row) => row.id}
      getLabel={locationLabel}
      searchUrl={(keyword, page) => locationSearchUrl(warehouseId, keyword, status, page)}
      byIdsBaseUrl={LOCATION_BY_IDS_PATH}
    />
  );
}
