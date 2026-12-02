// 単位マスタの一覧の読み込み(SWR)。読み込みの決まりは app/_shared/data/swr-presets.ts を参照。
// 以前は usePaginatedList(useEffect + apiFetch)で読んでいた。画面の動き・URL・件数は同じに保つ。
import { useCallback, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import type { ApiListResponse } from "../../../_shared/api/response-types";
import type { UnitRecord } from "../_types";

const UNIT_LIST_PATH = "/api/units";
/** Backend の DEFAULT_LIMIT(platform/http/pagination.ts)に合わせる */
const DEFAULT_LIMIT = 50;
const EMPTY_UNITS: UnitRecord[] = [];

export interface UnitSortKey {
  key: string;
  direction: "asc" | "desc";
}

interface UseUnitListOptions {
  /** 状態の絞り込み(active / temporary / suspended / all) */
  status: string;
  /** 会社設定の is_pagination_enabled。false の間は page/limit を送らず全件を取得する */
  paginationEnabled: boolean;
  /** false の間は読み込まない(権限・会社設定の確認中) */
  enabled: boolean;
}

/**
 * 単位一覧の読み込み(ページ・件数・並び順の状態を含む)。
 * - マウント時・条件変更時に読み込む。同じ条件の5分以内の再表示では読み込まない(MASTER_SWR_OPTIONS)。
 * - refetch(): 保存・削除・無効化の後に呼ぶ。今の条件を読み直し、他の条件の一覧は次に開く時に取り直す。
 */
export function useUnitList({ status, paginationEnabled, enabled }: UseUnitListOptions) {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_LIMIT);
  const [sortKeys, setSortKeys] = useState<UnitSortKey[]>([]);
  const { mutate } = useSWRConfig();

  // 状態の変化は少し待ってから読む(BUG-031 と同じ。タブを連打しても読み込みを増やさない)
  const baseUrl = `${UNIT_LIST_PATH}?${new URLSearchParams({ status }).toString()}`;
  const debouncedBaseUrl = useDebouncedValue(baseUrl);

  const queryParts: string[] = [];
  if (paginationEnabled) {
    queryParts.push(`page=${page}`, `limit=${limit}`);
  }
  if (sortKeys.length > 0) {
    queryParts.push(
      `sortBy=${encodeURIComponent(sortKeys.map((s) => s.key).join(","))}`,
      `sortOrder=${sortKeys.map((s) => s.direction).join(",")}`,
    );
  }
  const requestUrl =
    queryParts.length > 0 ? `${debouncedBaseUrl}&${queryParts.join("&")}` : debouncedBaseUrl;

  // keepPreviousData: 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の usePaginatedList と同じ)
  const { data, mutate: mutateCurrent } = useSWR<UnitRecord[] | ApiListResponse<UnitRecord>>(
    enabled ? requestUrl : null,
    { ...MASTER_SWR_OPTIONS, keepPreviousData: true },
  );

  // 形の違う応答(空のオブジェクトなど)では、一覧は空・件数は0として描画する(以前の usePaginatedList と同じ扱い)
  const isArrayResponse = Array.isArray(data);
  const items = isArrayResponse ? data : (data?.data ?? EMPTY_UNITS);
  const total = isArrayResponse ? data.length : (data?.pagination?.total ?? 0);
  const totalPages =
    isArrayResponse || !data?.pagination ? 1 : data.pagination.totalPages;

  const refetch = useCallback(async () => {
    // 今の条件以外の単位一覧は、5分のキャッシュを捨てる(次に開いた時に取り直す)
    await mutate(
      (key) =>
        typeof key === "string" &&
        key.startsWith(`${UNIT_LIST_PATH}?`) &&
        key !== requestUrl,
      undefined,
      { revalidate: true },
    );
    await mutateCurrent();
  }, [mutate, mutateCurrent, requestUrl]);

  const changeLimit = useCallback((nextLimit: number) => {
    setLimit(nextLimit);
    setPage(1);
  }, []);

  // ヘッダクリックソート(usePaginatedList と同じ動き):
  // 通常クリックは単一キーに置き換え、同じ列の再クリックで昇順⇔降順。Shift+クリックで複数キーに追加・トグル。
  const setSort = useCallback(
    (key: string, additive = false) => {
      let next: UnitSortKey[];
      if (additive) {
        const index = sortKeys.findIndex((s) => s.key === key);
        if (index === -1) {
          next = [...sortKeys, { key, direction: "asc" }];
        } else {
          next = sortKeys.map((s, i) =>
            i === index
              ? { key, direction: s.direction === "asc" ? "desc" : "asc" }
              : s,
          );
        }
      } else {
        const isOnlyKey = sortKeys.length === 1 && sortKeys[0].key === key;
        next = isOnlyKey
          ? [{ key, direction: sortKeys[0].direction === "asc" ? "desc" : "asc" }]
          : [{ key, direction: "asc" }];
      }
      setSortKeys(next);
      setPage(1);
    },
    [sortKeys],
  );

  return {
    items,
    page,
    setPage,
    limit,
    setLimit: changeLimit,
    total,
    totalPages,
    refetch,
    sortBy: sortKeys[0]?.key ?? null,
    sortDirection: sortKeys[0]?.direction ?? "asc",
    sortKeys,
    setSort,
  };
}
