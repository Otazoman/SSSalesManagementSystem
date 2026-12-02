"use client";

// 在庫・棚卸の画面の読み込み(SWR)。キーは API の URL(クエリを含む)。読まない時は null を渡す。
// preset(マスタ 5分・伝票 2秒の重複防止)は _shared/data/swr-presets.ts の決まりに従う。
import { useEffect, type Dispatch, type SetStateAction } from "react";
import useSWR from "swr";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../_shared/data/swr-presets";

/** 共通のマスタの key(同じ URL は画面が違っても1つのキャッシュを共有する) */
export const WAREHOUSES_URL = "/api/warehouses?status=active";
export const LOCATIONS_URL = "/api/locations?status=active";
export const PRODUCTS_URL = "/api/products?status=active";
export const PARTNERS_URL = "/api/partners?status=active";
export const USERS_URL = "/api/users";

/** マスタの読み込み(MASTER: 一度読んだ key は5分間、開き直しても読まない) */
export function useMasterRead<T>(key: string | null) {
  return useSWR<T>(key, (url: string) => apiFetch<T>(url), MASTER_SWR_OPTIONS);
}

/**
 * 伝票・在庫・明細などの読み込み(DOCUMENT: 2秒以内の重複だけ防ぐ)。
 * keepPreviousData: 条件が変わっても、新しい結果が来るまで前の一覧を表示する(一覧の検索向け)。
 */
export function useDocumentRead<T>(
  key: string | null,
  options: { defaultErrorMessage?: string; keepPreviousData?: boolean } = {},
) {
  const { defaultErrorMessage, keepPreviousData = false } = options;
  return useSWR<T>(
    key,
    (url: string) => apiFetch<T>(url, defaultErrorMessage ? { defaultErrorMessage } : {}),
    { ...DOCUMENT_SWR_OPTIONS, keepPreviousData },
  );
}

/** 読み込みの失敗を画面の文言にする(失敗していなければ空文字) */
export function errorMessage(error: unknown, fallback: string): string {
  if (!error) return "";
  return error instanceof Error ? error.message : fallback;
}

/**
 * 読み込みの失敗を、画面の error 状態へ反映する(フォームは保存時のエラーと同じ欄に出すため)。
 * 失敗が変わった時だけ反映する。
 */
export function useReportLoadError(message: string, setError: Dispatch<SetStateAction<string>>) {
  useEffect(() => {
    if (message) setError(message);
  }, [message, setError]);
}
