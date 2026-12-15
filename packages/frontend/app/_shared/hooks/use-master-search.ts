"use client";

// 候補検索(MasterSearchSelect)・名前の解決で使う、マスタの読み込み(PERF-13)。
// 一覧 API の応答は、page/limit を付けると {data, pagination}、付けないと配列。どちらでも行と総件数にそろえる。
import useSWR from "swr";
import { apiFetch } from "./use-api-fetch";
import { requestMasterRowById } from "./master-row-batch";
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
 * id で1件の行を読む(選択中の値の名前を出すため)。id が null の間は読まない。
 * 読みは master-row-batch で行う(同じ tick の id はまとめ、読んだ行はキャッシュする)。
 * row: undefined は読み込み中、null は見つからなかった。
 */
export function useMasterRowById<Row>(baseUrl: string, id: string | null) {
  const { data, error } = useSWR<Row | null>(
    id === null ? null : [baseUrl, id],
    ([base, key]: [string, string]) => requestMasterRowById<Row>(base, key),
    MASTER_SWR_OPTIONS,
  );
  return {
    row: id === null ? undefined : data,
    error: id === null ? undefined : error,
  };
}
