"use client";

// 取引先を候補検索で選ぶ欄(MasterSearchSelect の取引先版)。
// 候補は GET /api/partners の keyword・types・statuses 検索。既定は「有効・仮登録」(停止中は候補に出さない)。
// types="all"(または空の配列)の時は types を送らず、全種別(倉庫の取引先 WAREHOUSE を含む)を候補にする(履歴・検索の絞り込み用)。
// 選択中の停止中の取引先は、by-ids で名前を読んで表示する(候補から外すだけ)。
// 表示名は getLabel で変えられる(省略時は「コード 名前」)。
import { MasterSearchSelect, MASTER_SEARCH_LIMIT, type MasterSearchSelectProps } from "./MasterSearchSelect";
import type { PartnerListRow } from "../types/master-rows";
import { PARTNER_BY_IDS_PATH } from "../hooks/use-master-names";

/** 候補の取引先の種別(backend の types パラメータと同じ) */
export type PartnerSearchType = "CUSTOMER" | "SUPPLIER" | "BOTH" | "PROSPECT" | "WAREHOUSE";
/** types の「全種別」を表す値(types パラメータを送らない) */
export const PARTNER_SEARCH_ALL_TYPES = "all";

/** 候補の取引先の状態(backend の statuses パラメータと同じ。停止中は含めない) */
export type PartnerSearchStatus = "active" | "temporary" | "suspended";

export const PARTNER_SEARCH_DEFAULT_TYPES: PartnerSearchType[] = ["CUSTOMER", "BOTH"];
export const PARTNER_SEARCH_DEFAULT_STATUSES: PartnerSearchStatus[] = ["active", "temporary"];

export type PartnerSearchSelectProps = Omit<
  MasterSearchSelectProps<PartnerListRow>,
  "searchUrl" | "byIdsBaseUrl" | "getId"
> & {
  /** 候補の種別(既定は得意先・両方)。"all" または [] は全種別(types を送らない) */
  types?: PartnerSearchType[] | typeof PARTNER_SEARCH_ALL_TYPES;
  /** 候補の状態(既定は有効・仮登録。停止中は候補に出さない) */
  statuses?: PartnerSearchStatus[];
};

export function partnerSearchUrl(
  keyword: string,
  types: PartnerSearchType[] | typeof PARTNER_SEARCH_ALL_TYPES = PARTNER_SEARCH_DEFAULT_TYPES,
  statuses: PartnerSearchStatus[] = PARTNER_SEARCH_DEFAULT_STATUSES,
  page: number = 1,
): string {
  const params = new URLSearchParams({ keyword });
  // 全種別の時は types を付けない(backend は types 無しで全種別を返す)
  if (types !== PARTNER_SEARCH_ALL_TYPES && types.length > 0) params.set("types", types.join(","));
  params.set("statuses", statuses.join(","));
  params.set("page", String(page));
  params.set("limit", String(MASTER_SEARCH_LIMIT));
  params.set("sortBy", "id");
  params.set("sortOrder", "asc");
  return `/api/partners?${params.toString()}`;
}

export function PartnerSearchSelect({
  types = PARTNER_SEARCH_DEFAULT_TYPES,
  statuses = PARTNER_SEARCH_DEFAULT_STATUSES,
  ...rest
}: PartnerSearchSelectProps) {
  return (
    <MasterSearchSelect<PartnerListRow>
      {...rest}
      getId={(row) => row.id}
      searchUrl={(keyword, page) => partnerSearchUrl(keyword, types, statuses, page)}
      byIdsBaseUrl={PARTNER_BY_IDS_PATH}
    />
  );
}
