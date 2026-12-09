"use client";

// 画面一覧(GET /api/permissions/screens)の読み込み(SWR)。画面はこの hook 経由で読む(直接 fetch しない)。
// メニュー・権限の判定と、画面の一覧(マトリクス・承認フロー・申請履歴)で使う。
// 30秒以内の重複する読み込みを防ぐ。失敗時は ApiFetchError。
// キャッシュの決まりは swr-presets.ts の先頭を参照(同じ URL は画面が違っても1つのキャッシュを共有する)。
import useSWR, { type SWRConfiguration } from "swr";
import { swrAuthFetcher } from "./swr-provider";

/** 画面一覧の key(API の URL)。保存・取り込みの後に mutate する時も、この key を使う */
export const SCREEN_PERMISSIONS_KEY = "/api/permissions/screens";

/** 画面一覧の1件(メニュー・権限の判定に使う項目。一覧の画面ごとに必要な項目だけを使う) */
export interface ScreenPermissionEntry {
  name: string;
  resource: string;
  icon?: string | null;
  path?: string | null;
  category: string;
  /** 画面の中のタブ(一時保管など)。メニューには出さず、権限の判定にだけ使う */
  hideFromMenu?: boolean;
}

const SCREEN_PERMISSIONS_OPTIONS: SWRConfiguration = {
  dedupingInterval: 30_000,
};

/**
 * 画面一覧の読み込み。enabled が false の時は読まない(key を null にする)。
 * data は読み込み前・失敗時は undefined。error は失敗した時の ApiFetchError。
 */
export function useScreenPermissionsData<T = ScreenPermissionEntry>(
  enabled = true,
  options: { onError?: (error: unknown) => void } = {},
) {
  const { data, error, mutate } = useSWR(enabled ? SCREEN_PERMISSIONS_KEY : null, swrAuthFetcher, {
    ...SCREEN_PERMISSIONS_OPTIONS,
    onError: (err: unknown) => options.onError?.(err),
  });
  return {
    screens: data as T[] | undefined,
    error: error as unknown,
    mutate,
  };
}
