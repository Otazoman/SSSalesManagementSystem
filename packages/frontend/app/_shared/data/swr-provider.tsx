"use client";

// SWR の共通設定(全画面)。使い方・キャッシュの決まりは swr-presets.ts の先頭を参照。
import type { ReactNode } from "react";
import { SWRConfig, type ScopedMutator, type SWRConfiguration } from "swr";
import { apiFetch, ApiFetchError, goToPasswordChangePage } from "../hooks/use-api-fetch";

/**
 * SWR の読み込み関数。apiFetch と同じ動き(成功時は JSON、失敗時は Backend の message を使って Error を投げる)。
 */
export function swrFetcher(url: string): Promise<unknown> {
  return apiFetch<unknown>(url);
}

// ==========================================
// 認証・権限の読み込み(プロフィール・画面一覧)用。失敗の形は apiFetch と同じ(Backend の message を持つ)。
// 失敗時は ApiFetchError(status・code 付き)を投げ、401 や初回のパスワードの変更の判定に使えるようにする。
// ==========================================

/** 同じ key(URL)を最後に読んだ時刻。画面を移った時などに、30秒以上前のものだけ読み直すために使う */
const SHARED_READ_TTL_MS = 30_000;
const lastSharedReadAt = new Map<string, number>();

/**
 * 認証・権限の読み込み関数(プロフィール・画面一覧)。
 * 初回のパスワードの変更が必要な時(403・PASSWORD_CHANGE_REQUIRED)は、apiFetch と同じく変更の画面へ移す。
 * 失敗時は ApiFetchError を投げる(呼び出し元が続けて判断する)。
 */
export async function swrAuthFetcher(url: string): Promise<unknown> {
  // 読み始めた時刻を残す。失敗した時は残さない(次の画面の移動で、すぐ読み直せるように)
  lastSharedReadAt.set(url, Date.now());
  let res: Response;
  try {
    res = await fetch(url, { method: "GET", credentials: "include" });
  } catch (err) {
    lastSharedReadAt.delete(url);
    throw err;
  }
  const contentType = res.headers.get("Content-Type") || "";
  const data = contentType.includes("application/json")
    ? await res.json().catch(() => null)
    : null;
  if (!res.ok) {
    lastSharedReadAt.delete(url);
    const body = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
    const message = typeof body?.message === "string" ? body.message : "処理に失敗しました";
    const code = typeof body?.code === "string" ? body.code : undefined;
    if (res.status === 403 && code === "PASSWORD_CHANGE_REQUIRED") goToPasswordChangePage();
    throw new ApiFetchError(message, res.status, code);
  }
  return data;
}

/**
 * 認証・権限の読み込みの key を、最後に読んでから30秒以上たっていれば読み直す(画面を移った時に使う)。
 * 30秒以内なら何もしない(SWR の dedupingInterval と同じ30秒)。
 */
export function revalidateSharedIfStale(mutate: ScopedMutator, keys: readonly string[]): void {
  const now = Date.now();
  for (const key of keys) {
    if (now - (lastSharedReadAt.get(key) ?? 0) >= SHARED_READ_TTL_MS) void mutate(key);
  }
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
 * app/layout.tsx で、画面の本体(認証画面かどうかで分ける)を包む。
 * キャッシュは scope ごとに分ける。scope が変わると SWRConfig を作り直し、空のキャッシュで描画する。
 * layout では "auth"(認証画面)と "app"(それ以外)を渡す。認証画面に入ると空になる。
 * 注意: 利用者の切り替えはこの scope では扱わない。ログイン画面を通らずに利用者が変わることがある
 * (別のタブでのログイン等)。その時は useResetSharedCacheOnUserChange(app/layout.tsx の AppShell)が
 * 認証・権限以外の読み込みの結果を捨て、画面を作り直す。
 */
export function SwrProvider({ scope, children }: { scope: string; children: ReactNode }) {
  return (
    <SWRConfig key={scope} value={{ ...SWR_BASE_CONFIG, provider: () => new Map() }}>
      {children}
    </SWRConfig>
  );
}
