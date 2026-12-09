"use client";

// ログイン中の利用者のプロフィール(GET /api/auth/profile)の読み込み(SWR)。画面はこの hook 経由で読む(直接 fetch しない)。
// 30秒以内の重複する読み込みを防ぐ。失敗時は ApiFetchError(status・code 付き)。
// キャッシュの決まりは swr-presets.ts の先頭を参照。
import { useState } from "react";
import type { ScopedMutator, SWRConfiguration } from "swr";
import useSWR, { useSWRConfig } from "swr";
import { swrAuthFetcher } from "./swr-provider";
import { COMPANY_SETTINGS_KEY } from "./use-company-settings-data";
import { SCREEN_PERMISSIONS_KEY } from "./use-screen-permissions-data";

/** プロフィールの key(API の URL)。保存の後に mutate する時も、この key を使う */
export const AUTH_PROFILE_KEY = "/api/auth/profile";

/** 応答の型(以前の res.json() と同じ。画面ごとに使う項目が違うため、型は付けない) */
export type AuthProfileResponse = Awaited<ReturnType<Response["json"]>>;

const AUTH_PROFILE_OPTIONS: SWRConfiguration = {
  dedupingInterval: 30_000,
};

/**
 * プロフィールの読み込み。enabled が false の時は読まない(key を null にする。認証画面など)。
 * profile は読み込み前・失敗時は undefined。error は失敗した時の ApiFetchError。
 * 注意: profile は SWR のキャッシュの中の値そのもの。書き換える時は複製してから変える。
 */
export function useAuthProfileData(enabled = true) {
  const { data, error, mutate } = useSWR(
    enabled ? AUTH_PROFILE_KEY : null,
    swrAuthFetcher,
    AUTH_PROFILE_OPTIONS,
  );
  return {
    profile: data as AuthProfileResponse | undefined,
    error: error as unknown,
    mutate,
  };
}

/**
 * 権限・会社設定の保存の後に、それから決まるプロフィール・画面一覧・会社設定を読み直す
 * (表示中のものは今すぐ、そうでないものは次に開く時に取り直す)。
 */
export function reloadSharedAuthAndSettings(mutate: ScopedMutator): void {
  void mutate(AUTH_PROFILE_KEY);
  void mutate(SCREEN_PERMISSIONS_KEY);
  void mutate(COMPANY_SETTINGS_KEY);
}

/**
 * 利用者(プロフィールの ID)が変わった時に、認証・権限以外の読み込みの結果を捨てる。
 * 利用者が変わる時は、画面の本体を userKey で作り直す(key を変える)。その描画より前に捨てるため、
 * 作り直された画面は前の利用者の値を読まない。
 * 捨てるのは cache の中の値と、同じ読み込みを使い回す印(dedupe)。印を消さないと、
 * 前の利用者が数秒以内に読んだ値を新しい利用者に返してしまう。
 * 描画の中で呼ぶ(setState を effect の中で使わない。利用者が変わった時の1回だけ動く)。
 */
export function useResetSharedCacheOnUserChange(userKey: string): void {
  const { cache, mutate } = useSWRConfig();
  const [resetFor, setResetFor] = useState(userKey);
  if (resetFor !== userKey) {
    setResetFor(userKey);
    const keep = (key: unknown) => key === AUTH_PROFILE_KEY || key === SCREEN_PERMISSIONS_KEY;
    // 先に印を消す(値を消す前に、消す対象の key を一覧にするため)
    void mutate((key) => !keep(key));
    for (const key of Array.from(cache.keys())) {
      if (!keep(key)) cache.delete(key);
    }
  }
}

/**
 * ログアウト・ログインの時に、認証・権限・会社設定の読み込みの結果を捨てる
 * (前の利用者の値を次に使わないため)。
 */
export function clearSharedAuthAndSettings(mutate: ScopedMutator): void {
  void mutate(AUTH_PROFILE_KEY, undefined, { revalidate: false });
  void mutate(SCREEN_PERMISSIONS_KEY, undefined, { revalidate: false });
  void mutate(COMPANY_SETTINGS_KEY, undefined, { revalidate: false });
}
