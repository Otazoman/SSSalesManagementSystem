// 購買の伝票一覧(発注・購買申請・仕入・支払)の読み込み。SWR の keyed 読み込みで、一覧の条件を key にする。
// 以前の命令的な読み込み(effect と sync 関数で state に入れる方式)と同じ呼び出し口(requestList・setSort・setPage・setLimit)を返す。
// 読み込みの preset は DOCUMENT(2秒以内の重複だけ防ぐ)。条件が変わる時は前の一覧を表示したまま新しい結果を待つ(keepPreviousData)。
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { swrFetcher } from "../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS } from "../../_shared/data/swr-presets";
import type { ApiListResponse } from "../../_shared/api/response-types";
import { csvDownloadUrl } from "../../_shared/api/csv-download-url";

export type PurchaseListSortKey = { key: string; direction: "asc" | "desc" };

/** 一覧の条件(検索条件・ページ・件数・並び順)。requested は最初の読み込み依頼の後に true になる */
export interface PurchaseListQuery<F> {
  requested: boolean;
  filters: F;
  page: number;
  limit: number;
  sortKeys: PurchaseListSortKey[];
}

type PurchaseListResponse<T> = T[] | ApiListResponse<T>;

interface UsePurchaseDocumentListOptions<F> {
  /** false の間は読まない(権限の確認中・権限なし) */
  enabled: boolean;
  /** 検索条件の初期値(初回の描画だけに使う) */
  initialFilters: F;
  /** 条件から URL を作る。SWR のキーを兼ねるため、同じ条件なら同じ URL になること。モジュールの関数を渡す(毎回変わらない)。withPaging:false の時は page/limit を付けない(CSV 用) */
  buildUrl: (query: PurchaseListQuery<F>, withPaging?: boolean) => string;
  /** ヘッダクリックソートで、ページを 1 に戻すかどうか(発注・購買申請は戻す。仕入・支払は従来どおり今のページのまま) */
  sortResetsPage: boolean;
  /** 取得に失敗した時に console に出す文言 */
  errorLabel: string;
}

const NO_RECORDS: unknown[] = [];

/** 並び順の切り替え(ヘッダクリック。Shift で追加)。従来の各 hook と同じ規則 */
function nextSortKeys(
  prev: PurchaseListSortKey[],
  key: string,
  additive: boolean,
): PurchaseListSortKey[] {
  if (additive) {
    const index = prev.findIndex((s) => s.key === key);
    if (index === -1) return [...prev, { key, direction: "asc" }];
    return prev.map((s, i) =>
      i === index ? { key, direction: s.direction === "asc" ? "desc" : "asc" } : s,
    );
  }
  const isOnlyKey = prev.length === 1 && prev[0].key === key;
  return isOnlyKey
    ? [{ key, direction: prev[0].direction === "asc" ? "desc" : "asc" }]
    : [{ key, direction: "asc" }];
}

export function usePurchaseDocumentList<F, T>({
  enabled,
  initialFilters,
  buildUrl,
  sortResetsPage,
  errorLabel,
}: UsePurchaseDocumentListOptions<F>) {
  const [query, setQuery] = useState<PurchaseListQuery<F>>(() => ({
    requested: false,
    filters: initialFilters,
    page: 1,
    limit: 50,
    sortKeys: [],
  }));
  // 直近の条件(ボタン・ヘッダの操作で、次の条件を作る元にする)
  const queryRef = useRef(query);
  // 描画中の設定と SWR のキー(commit で、同じ一覧を読み直すかどうかの判定に使う)
  const renderedRef = useRef<{
    key: string | null;
    enabled: boolean;
    buildUrl: UsePurchaseDocumentListOptions<F>["buildUrl"];
  } | null>(null);

  const requestKey =
    enabled && query.requested ? buildUrl(query) : null;

  useLayoutEffect(() => {
    renderedRef.current = { key: requestKey, enabled, buildUrl };
  });

  const { mutate } = useSWRConfig();
  const fetcher = useCallback(
    (url: string) => swrFetcher(url) as Promise<PurchaseListResponse<T>>,
    [],
  );
  const { data } = useSWR<PurchaseListResponse<T>>(requestKey, fetcher, {
    ...DOCUMENT_SWR_OPTIONS,
    // 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の useState 版と同じ)
    keepPreviousData: true,
    onError: (err: unknown) => console.error(errorLabel, err),
  });

  // 条件を更新する。キーが変わる時は描画後に SWR が読む。同じキーのままの時(保存後の再読み込みなど)は mutate で読み直す
  const commit = useCallback(
    async (next: PurchaseListQuery<F>) => {
      const rendered = renderedRef.current;
      const nextKey =
        rendered && rendered.enabled && next.requested
          ? rendered.buildUrl(next)
          : null;
      const prevKey = rendered?.key ?? null;
      queryRef.current = next;
      setQuery(next);
      if (nextKey !== null && nextKey === prevKey) {
        await mutate(nextKey);
      }
    },
    [mutate],
  );

  /** 一覧の読み込み(従来の sync 関数と同じ呼び出し規約)。overrides 未指定の page/limit は今の値を使う */
  const requestList = useCallback(
    (filters: F, overrides?: { page?: number; limit?: number }) => {
      const current = queryRef.current;
      return commit({
        ...current,
        requested: true,
        filters,
        page: overrides?.page ?? current.page,
        limit: overrides?.limit ?? current.limit,
      });
    },
    [commit],
  );

  const setPage = useCallback(
    (nextPage: number) => commit({ ...queryRef.current, page: nextPage }),
    [commit],
  );

  const setLimit = useCallback(
    (nextLimit: number) => commit({ ...queryRef.current, limit: nextLimit, page: 1 }),
    [commit],
  );

  const setSort = useCallback(
    (key: string, additive = false) => {
      const current = queryRef.current;
      void commit({
        ...current,
        sortKeys: nextSortKeys(current.sortKeys, key, additive),
        ...(sortResetsPage ? { page: 1 } : {}),
      });
    },
    [commit, sortResetsPage],
  );

  const records = (Array.isArray(data) ? data : (data?.data ?? NO_RECORDS)) as T[];
  const total = Array.isArray(data) ? data.length : (data?.pagination?.total ?? 0);
  const totalPages =
    Array.isArray(data) || !data?.pagination ? 1 : data.pagination.totalPages;

  return {
    records,
    total,
    totalPages,
    page: query.page,
    limit: query.limit,
    sortKeys: query.sortKeys,
    /** 直近に読み込みを依頼した検索条件 */
    lastFilters: query.filters,
    requestList,
    setPage,
    setLimit,
    setSort,
  };
}

/**
 * PERF-14: CSV の URL。一覧の適用中の検索条件(filters)だけを、一覧と同じ URL の作り方で付ける
 * (ページ分割・件数・並び順は付けない)。条件が無ければ素のパス。
 */
export function buildCsvUrlOfFilters<F>(
  csvPath: string,
  buildUrl: (query: PurchaseListQuery<F>, withPaging?: boolean) => string,
  filters: F,
): string {
  return csvDownloadUrl(
    csvPath,
    buildUrl({ requested: true, filters, page: 1, limit: 1, sortKeys: [] }, false),
  );
}

function appendSortParams(params: URLSearchParams, sortKeys: PurchaseListSortKey[]) {
  if (sortKeys.length > 0) {
    params.append("sortBy", sortKeys.map((s) => s.key).join(","));
    params.append("sortOrder", sortKeys.map((s) => s.direction).join(","));
  }
}

/**
 * 発注・購買申請の URL を作る(状態 status と検索条件 filters)。
 * 並びは従来どおり: status → 検索条件(空欄は外す) → 並び順 → page/limit。
 */
export function buildStatusListUrlBuilder(basePath: string) {
  return (
    query: PurchaseListQuery<{ status: string; filters: Record<string, string> }>,
    withPaging = true,
  ): string => {
    const params = new URLSearchParams();
    const { status, filters } = query.filters;
    if (status && status !== "all") params.append("status", status);
    Object.entries(filters).forEach(([key, value]) => {
      if (value) params.append(key, value);
    });
    appendSortParams(params, query.sortKeys);
    // PERF-12: withPaging:false(CSV 用)の時は page/limit を付けない
    if (withPaging) {
      params.append("page", String(query.page));
      params.append("limit", String(query.limit));
    }
    return `${basePath}?${params.toString()}`;
  };
}

/**
 * 仕入・支払の URL を作る(検索条件 filters のみ。"all" と空欄は外す)。
 * 並びは従来どおり: 検索条件 → page/limit → 並び順。
 */
export function buildFilterListUrlBuilder(basePath: string) {
  return (query: PurchaseListQuery<Record<string, string>>, withPaging = true): string => {
    const params = new URLSearchParams();
    Object.entries(query.filters).forEach(([key, value]) => {
      if (value && value !== "all") params.append(key, value);
    });
    // PERF-12: withPaging:false(CSV 用)の時は page/limit を付けない
    if (withPaging) {
      params.append("page", String(query.page));
      params.append("limit", String(query.limit));
    }
    appendSortParams(params, query.sortKeys);
    return `${basePath}?${params.toString()}`;
  };
}
