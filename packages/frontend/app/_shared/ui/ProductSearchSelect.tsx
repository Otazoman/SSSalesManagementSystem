"use client";

// 品目を候補検索で選ぶ欄(MasterSearchSelect の品目版)。候補は GET /api/products の keyword 検索(有効な品目が既定)。
import { MasterSearchSelect, MASTER_SEARCH_LIMIT, type MasterSearchSelectProps } from "./MasterSearchSelect";
import type { ProductListRow } from "../types/master-rows";
import { PRODUCT_BY_IDS_PATH } from "../hooks/use-master-names";

/** 候補の状態: "active"(有効のみ・既定) または "all"(停止中・仮登録を含む) */
export type ProductSearchStatus = "active" | "all";

export type ProductSearchSelectProps = Omit<
  MasterSearchSelectProps<ProductListRow>,
  "searchUrl" | "byIdsBaseUrl" | "getId" | "isCandidate"
> & {
  status?: ProductSearchStatus;
};

/** 候補の一覧の URL(page は 1 始まり。省略時は 1 ページ目。keyword が空なら絞り込まない) */
export function productSearchUrl(keyword: string, status: ProductSearchStatus = "active", page: number = 1): string {
  const params = new URLSearchParams({
    keyword,
    status,
    page: String(page),
    limit: String(MASTER_SEARCH_LIMIT),
    sortBy: "id",
    sortOrder: "asc",
  });
  return `/api/products?${params.toString()}`;
}

export function ProductSearchSelect({ status = "active", ...rest }: ProductSearchSelectProps) {
  return (
    <MasterSearchSelect<ProductListRow>
      {...rest}
      getId={(row) => row.id}
      searchUrl={(keyword, page) => productSearchUrl(keyword, status, page)}
      byIdsBaseUrl={PRODUCT_BY_IDS_PATH}
    />
  );
}
