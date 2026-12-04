"use client";

import { useState, useCallback, useRef } from "react";
import useSWR, { useSWRConfig } from "swr";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { usePaginationSetting } from "../../../_shared/hooks/use-pagination-setting";
import { ApiListResponse } from "../../../_shared/api/response-types";
import { JournalBatchRecord } from "../_types";

const NO_BATCHES: JournalBatchRecord[] = [];

/** 仕訳バッチ一覧の URL(検索条件・ページ・件数・並び順)。SWR のキーを兼ねる */
function buildJournalBatchesUrl(
  filters: Record<string, string>,
  paginationEnabled: boolean,
  page: number,
  limit: number,
  sortKeys: { key: string; direction: "asc" | "desc" }[],
): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value && value !== "all") {
      params.append(key, value);
    }
  });
  if (paginationEnabled) {
    params.append("page", String(page));
    params.append("limit", String(limit));
  }
  if (sortKeys.length > 0) {
    params.append("sortBy", sortKeys.map((s) => s.key).join(","));
    params.append("sortOrder", sortKeys.map((s) => s.direction).join(","));
  }
  return `/api/journal-batches?${params.toString()}`;
}

// K-6-3: purchase/payment/_hooks/usePayment.tsと同じ構成(一覧+ページング+ヘッダクリックソート)
export function useJournalBatches() {
  const { paginationEnabled } = usePaginationSetting();
  // 一覧の検索条件・ページ・件数。syncBatches で更新し、その値の URL を SWR で読む(最初の syncBatches まで読まない)
  const [listQuery, setListQuery] = useState<{
    filters: Record<string, string>;
    page: number;
    limit: number;
  } | null>(null);
  const lastFiltersRef = useRef<Record<string, string>>({});
  const pageLimitRef = useRef({ page: 1, limit: 50 });
  // 最後に読み込みを指示した URL(同じ URL の時だけ mutate で読み直す)
  const lastSyncedUrlRef = useRef<string | null>(null);
  const { mutate: mutateList } = useSWRConfig();

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [sortKeys, setSortKeys] = useState<{ key: string; direction: "asc" | "desc" }[]>([]);
  const setSort = useCallback((key: string, additive = false) => {
    setSortKeys((prev) => {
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
    });
  }, []);

  // 一覧の読み込み(SWR)。キーは一覧の URL(検索条件・ページ・件数・並び順を含む)
  const listUrl = listQuery
    ? buildJournalBatchesUrl(listQuery.filters, paginationEnabled, listQuery.page, listQuery.limit, sortKeys)
    : null;
  const { data: listData, isValidating: loading } = useSWR<
    JournalBatchRecord[] | ApiListResponse<JournalBatchRecord>
  >(listUrl, (url: string) => swrFetcher(url) as Promise<JournalBatchRecord[] | ApiListResponse<JournalBatchRecord>>, {
    ...DOCUMENT_SWR_OPTIONS,
    // 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の useState 版と同じ)
    keepPreviousData: true,
    onError: (err) => setError(err instanceof Error ? err.message : "仕訳バッチ一覧の取得に失敗しました"),
  });
  const batches = Array.isArray(listData) ? listData : (listData?.data ?? NO_BATCHES);
  const total = Array.isArray(listData) ? listData.length : (listData?.pagination?.total ?? 0);
  const totalPages =
    Array.isArray(listData) || !listData?.pagination ? 1 : listData.pagination.totalPages;

  // 読み込みの実行(従来の syncBatches と同じ呼び出し規約)。
  // overrides 未指定時は現在のpage/limitを使う。条件が変われば新しいキーを読み、同じ条件なら mutate で読み直す。
  const syncBatches = useCallback(
    async (filters: Record<string, string>, overrides?: { page?: number; limit?: number }) => {
      lastFiltersRef.current = filters;
      const nextPage = overrides?.page ?? pageLimitRef.current.page;
      const nextLimit = overrides?.limit ?? pageLimitRef.current.limit;

      pageLimitRef.current = { page: nextPage, limit: nextLimit };
      const nextUrl = buildJournalBatchesUrl(filters, paginationEnabled, nextPage, nextLimit, sortKeys);
      // 前回と同じ読み込み(同じ条件の読み直し)なら mutate で読み直す。条件が変わった時は描画で新しいキーが読まれる
      const isReread = nextUrl === lastSyncedUrlRef.current;
      lastSyncedUrlRef.current = nextUrl;
      setListQuery({ filters, page: nextPage, limit: nextLimit });
      if (isReread) await mutateList(nextUrl, undefined, { revalidate: true });
    },
    [paginationEnabled, sortKeys, mutateList],
  );

  const setPage = useCallback(
    (nextPage: number) => {
      void syncBatches(lastFiltersRef.current, { page: nextPage });
    },
    [syncBatches],
  );

  const setLimit = useCallback(
    (nextLimit: number) => {
      void syncBatches(lastFiltersRef.current, { limit: nextLimit, page: 1 });
    },
    [syncBatches],
  );

  return {
    batches,
    loading,
    sortBy: sortKeys[0]?.key ?? null,
    sortDirection: sortKeys[0]?.direction ?? "asc",
    sortKeys,
    setSort,
    paginationEnabled,
    page: listQuery?.page ?? 1,
    setPage,
    limit: listQuery?.limit ?? 50,
    setLimit,
    total,
    totalPages,
    message,
    setMessage,
    error,
    setError,
    syncBatches,
  };
}
