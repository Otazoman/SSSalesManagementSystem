"use client";

// BUG-162: 伝票を一覧から選ぶ画面の読み取り(SWR)。一覧の URL・日付の並び順を受け取り、
// 検索語(番号または件名)とページを持つ。会社設定のページネーションの有無には関係なく、
// page・limit・sortBy・sortOrder・keyword を必ず付けて1回だけ問い合わせる(応答は {data, pagination})。
import { useState } from "react";
import useSWR from "swr";
import { apiFetch } from "./use-api-fetch";
import { useDebouncedValue } from "./use-debounced-value";
import { DOCUMENT_SWR_OPTIONS } from "../data/swr-presets";
import type { ApiListResponse, PaginationMeta } from "../api/response-types";

/** 伝票を選ぶ画面の1ページの件数 */
export const DOCUMENT_PICKER_LIMIT = 20;

export interface UseDocumentPickerOptions {
  /** 一覧の API のパス(クエリを含んでよい。例 "/api/sales-orders?status=APPROVED")。null の間は読まない */
  listUrl: string | null;
  /** 日付の列(例 "orderDate")。並びは「この日付の新しい順 → 番号の降順」 */
  sortBy: string;
  /** 初期の検索語 */
  initialKeyword?: string;
  /** 状態の絞り込み(カンマ区切り。例 "APPROVED,PARTIALLY_FULFILLED")。未指定なら status を付けない(BUG-165) */
  status?: string;
}

/** 一覧 API の URL を組み立てる(page・limit・並び順・検索語を付ける) */
export function buildDocumentPickerUrl(
  listUrl: string,
  options: { page: number; keyword: string; sortBy: string; status?: string },
): string {
  const params = new URLSearchParams({
    page: String(options.page),
    limit: String(DOCUMENT_PICKER_LIMIT),
    sortBy: `${options.sortBy},id`,
    sortOrder: "desc,desc",
  });
  if (options.keyword) params.set("keyword", options.keyword);
  // BUG-165: 状態の絞り込みは指定された時だけ付ける(既存の呼び出しの URL は変わらない)
  if (options.status) params.set("status", options.status);
  const separator = listUrl.includes("?") ? "&" : "?";
  return `${listUrl}${separator}${params.toString()}`;
}

export function useDocumentPicker<T>({ listUrl, sortBy, initialKeyword = "", status }: UseDocumentPickerOptions) {
  const [search, setSearch] = useState(initialKeyword);
  // BUG-031: 入力のたびに読まないよう、少し待ってから検索語を反映する
  const keyword = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);

  // 検索語(または一覧の URL)が変わったら1ページ目に戻す。描画の中で状態を合わせる(effect を使わない)
  const sourceKey = `${listUrl ?? ""}\n${keyword}`;
  const [pagedSource, setPagedSource] = useState(sourceKey);
  if (sourceKey !== pagedSource) {
    setPagedSource(sourceKey);
    setPage(1);
  }

  const url = listUrl === null ? null : buildDocumentPickerUrl(listUrl, { page, keyword, sortBy, status });
  // 読み込み中は前の一覧を出す(keepPreviousData)。読み込みの決まりは DOCUMENT_SWR_OPTIONS(useDocumentRead と同じ)
  const { data, error, isValidating } = useSWR<ApiListResponse<T>>(
    url,
    (u: string) => apiFetch<ApiListResponse<T>>(u),
    { ...DOCUMENT_SWR_OPTIONS, keepPreviousData: true },
  );

  const pagination: PaginationMeta | undefined = data?.pagination;
  return {
    items: data?.data ?? [],
    total: pagination?.total ?? 0,
    totalPages: pagination?.totalPages ?? 0,
    page,
    setPage,
    keyword: search,
    setKeyword: setSearch,
    loading: url !== null && error === undefined && (isValidating || data === undefined),
    error: error === undefined ? "" : error instanceof Error ? error.message : "伝票一覧の取得に失敗しました",
  };
}
