"use client";

// 候補検索(MasterSearchSelect)・名前の解決で使う、マスタの読み込み(PERF-13)。
// 一覧 API の応答は、page/limit を付けると {data, pagination}、付けないと配列。どちらでも行と総件数にそろえる。
import useSWR from "swr";
import useSWRInfinite from "swr/infinite";
import { apiFetch } from "./use-api-fetch";
import { requestMasterRowById, type MasterRowKey } from "./master-row-batch";
import { MASTER_SWR_OPTIONS } from "../data/swr-presets";

export interface MasterSearchResult<Row> {
  rows: Row[];
  /** 検索条件に一致する総件数(ページの外も含む)。配列の応答では行数と同じ */
  total: number;
}

/** 一覧 API の応答(配列 または {data, pagination})を、行と総件数の形にそろえる */
export function normalizeMasterListResponse<Row>(body: unknown): MasterSearchResult<Row> {
  if (Array.isArray(body)) return { rows: body as Row[], total: body.length };
  if (body && typeof body === "object" && Array.isArray((body as { data?: unknown }).data)) {
    const { data, pagination } = body as { data: Row[]; pagination?: { total?: unknown } };
    const total = typeof pagination?.total === "number" ? pagination.total : data.length;
    return { rows: data, total };
  }
  return { rows: [], total: 0 };
}

/**
 * 候補の一覧を読む。url が null の間は読まない(キーワードが無い時など)。
 * キーワードが変わったら、前の結果は残さず、新しい結果を待つ(古い候補を選ばせないため)。
 */
export function useMasterSearch<Row>(url: string | null) {
  const { data, error } = useSWR<MasterSearchResult<Row>>(
    url,
    async (key: string) => normalizeMasterListResponse<Row>(await apiFetch<unknown>(key)),
    MASTER_SWR_OPTIONS,
  );
  return {
    page: url === null ? undefined : data,
    error: url === null ? undefined : error,
    loading: url !== null && data === undefined && !error,
  };
}

/**
 * 候補を、ページごとに読んで積み上げる(「さらに表示」で次のページを足す)。
 * buildUrl(page) は page(1始まり)の一覧の URL を返す。null の間は読まない。
 * キーワードが変わると URL の先頭ページが変わるため、積み上げは捨てられ、page 1 から読み直す。
 * 次のページは loadMore() で読む(自動では読まない)。空のページが返ったら、それ以上は読まない。
 */
export function useMasterSearchPaged<Row>(buildUrl: ((page: number) => string) | null) {
  const getKey = (pageIndex: number, previousPage: MasterSearchResult<Row> | null) => {
    if (buildUrl === null) return null;
    if (previousPage && previousPage.rows.length === 0) return null;
    return buildUrl(pageIndex + 1);
  };
  const { data, error, size, setSize, isValidating } = useSWRInfinite<MasterSearchResult<Row>>(
    getKey,
    async (key: string) => normalizeMasterListResponse<Row>(await apiFetch<unknown>(key)),
    {
      ...MASTER_SWR_OPTIONS,
      // 次のページを足す時に、読み込み済みのページを読み直さない
      revalidateFirstPage: false,
      revalidateAll: false,
    },
  );
  const pages = buildUrl === null ? undefined : data;
  const rows = (pages ?? []).flatMap((p) => p.rows);
  const last = pages?.[pages.length - 1];
  const total = last?.total;
  const hasMore = total !== undefined && rows.length < total && (last?.rows.length ?? 0) > 0;
  return {
    rows,
    total,
    hasMore,
    loading: buildUrl !== null && data === undefined && !error,
    loadingMore: buildUrl !== null && data !== undefined && isValidating && size > (data?.length ?? 0),
    error: buildUrl === null ? undefined : error,
    loadMore: () => {
      if (hasMore && !isValidating) void setSize(size + 1);
    },
  };
}

/**
 * id で1件の行を読む(選択中の値の名前を出すため)。id が null の間は読まない。
 * 読みは master-row-batch で行う(同じ tick の id はまとめ、読んだ行はキャッシュする)。
 * getKey: by-ids の行を id と照らし合わせる key(省略時は行の id。ユーザーは従業員番号)。
 * row: undefined は読み込み中、null は見つからなかった。
 */
export function useMasterRowById<Row>(baseUrl: string, id: string | null, getKey?: MasterRowKey<Row>) {
  const { data, error } = useSWR<Row | null>(
    id === null ? null : [baseUrl, id],
    ([base, key]: [string, string]) => requestMasterRowById<Row>(base, key, getKey),
    MASTER_SWR_OPTIONS,
  );
  return {
    row: id === null ? undefined : data,
    error: id === null ? undefined : error,
  };
}
