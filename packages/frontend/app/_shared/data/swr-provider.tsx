"use client";

// SWR の共通設定(全画面)。使い方・キャッシュの決まりは swr-presets.ts の先頭を参照。
import type { ReactNode } from "react";
import { SWRConfig, type SWRConfiguration } from "swr";
import { apiFetch } from "../hooks/use-api-fetch";

/**
 * SWR の読み込み関数。apiFetch と同じ動き(成功時は JSON、失敗時は Backend の message を使って Error を投げる)。
 */
export function swrFetcher(url: string): Promise<unknown> {
  return apiFetch<unknown>(url);
}

/** 全画面で共通の SWR の設定。テストでも同じ値を使う(キャッシュの共有だけテストごとに分ける) */
export const SWR_BASE_CONFIG: SWRConfiguration = {
  fetcher: swrFetcher,
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
  refreshInterval: 0,
  shouldRetryOnError: false,
};

/**
 * app/layout.tsx で全体を包む。
 * キャッシュは利用者ごと(scope ごと)に分ける。scope が変わると SWRConfig を作り直し、空のキャッシュで描画する
 * (前の利用者の一覧を見せない)。scope には、ログイン中の利用者の id・未確定の "unknown"・認証画面の "auth" を渡す。
 */
export function SwrProvider({ scope, children }: { scope: string; children: ReactNode }) {
  return (
    <SWRConfig key={scope} value={{ ...SWR_BASE_CONFIG, provider: () => new Map() }}>
      {children}
    </SWRConfig>
  );
}
