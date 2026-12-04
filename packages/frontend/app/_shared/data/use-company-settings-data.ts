"use client";

// 会社設定(GET /api/company-settings)の読み込み(SWR)。画面はこの hook 経由で読む(直接 fetch しない)。
// 応答の型は packages/shared の CompanySettingsClientResponse(取得 API と同じ定義)。
// キャッシュの決まりは swr-presets.ts の先頭を参照(同じ URL は画面が違っても1つのキャッシュを共有する)。
import { useCallback } from "react";
import useSWR, { useSWRConfig, type SWRConfiguration } from "swr";
import type { CompanySettingsClientResponse } from "shared/admin/company-settings";
import { swrFetcher } from "./swr-provider";

/** 会社設定の key(API の URL)。保存後に mutate する時も、この key を使う */
export const COMPANY_SETTINGS_KEY = "/api/company-settings";

/** 通常の画面: 30秒以内の重複する読み込みを防ぐ(従来の apiFetchShared と同じ鮮度) */
const CACHED_OPTIONS: SWRConfiguration = {
  dedupingInterval: 30_000,
};

/**
 * 編集画面: 開くたびに最新を読む(キャッシュを表示に使わず、読み直しの応答で初期化する)。
 * 保存時は画面全体の設定を PUT するため、古い値で上書きしないようにする。
 */
const FRESH_OPTIONS: SWRConfiguration = {
  dedupingInterval: 0,
  revalidateOnMount: true,
};

export interface UseCompanySettingsDataOptions {
  /** true なら開くたびに読み直す(編集画面向け) */
  fresh?: boolean;
  /** 読み込みが成功するたびに呼ばれる(編集画面が、読み直しの応答で初期化するために使う) */
  onLoad?: (settings: CompanySettingsClientResponse) => void;
  /** 読み込みが失敗した時に呼ばれる(画面の文言を出す時に使う。effect の中で state を更新しないため、ここで扱う) */
  onError?: (error: unknown) => void;
}

/**
 * 会社設定の読み込み。
 * settings は読み込み前・失敗時は undefined。error は失敗した時の Error(読み込みの成否は error で判定する)。
 */
export function useCompanySettingsData(options: UseCompanySettingsDataOptions = {}) {
  const { fresh = false, onLoad, onError } = options;
  const { data, error, isLoading, mutate } = useSWR(COMPANY_SETTINGS_KEY, swrFetcher, {
    ...(fresh ? FRESH_OPTIONS : CACHED_OPTIONS),
    onSuccess: (value) => onLoad?.(value as CompanySettingsClientResponse),
    onError: (err: unknown) => onError?.(err),
  });
  return {
    settings: data as CompanySettingsClientResponse | undefined,
    error: error as unknown,
    isLoading,
    mutate,
  };
}

/**
 * ボタンやモーダルを開く操作の中で、会社設定を読む(画面の表示時ではなく、操作の時に読む場合)。
 * 読んだ結果は SWR のキャッシュへ入れるため、同じ画面の useCompanySettingsData の表示にも反映される。
 * 読み込みの回数は抑えない(操作のたびに読む)。失敗時は Promise が reject する。
 */
export function useLoadCompanySettings() {
  const { mutate } = useSWRConfig();
  return useCallback(
    () =>
      mutate<CompanySettingsClientResponse>(
        COMPANY_SETTINGS_KEY,
        swrFetcher(COMPANY_SETTINGS_KEY) as Promise<CompanySettingsClientResponse>,
        { revalidate: false },
      ),
    [mutate],
  );
}
