// Cloudflare Turnstile(ボット対策)の、サーバー側の確認(Siteverify)。使うのは Frontend Worker(proxy.ts)だけ。
// 画面は token を、リクエストヘッダー cf-turnstile-response で送る(リクエストの本文・API の仕様は変えない)。
// 確認に通ったリクエストだけを Backend へ転送する。Backend 側では確認しない。
//
// 秘密の値の binding が無い時も、値が読めない時も、API キーの欠落と同じく設定不備(500)として止める(fail closed)。
// 確認を外すのは設定を直すときだけで、ローカル開発・テストでもテスト用の値を登録して使う。

export const TURNSTILE_TOKEN_HEADER = "cf-turnstile-response";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Turnstile の確認が必要な API(ログイン画面・パスワード再設定画面・初期管理者の登録画面から呼ばれるもの) */
export const TURNSTILE_PROTECTED_API_PATHS: ReadonlySet<string> = new Set([
  "/api/auth/login",
  "/api/users/forgot-password",
  "/api/users/setup-admin",
]);

export function isTurnstileProtectedRequest(method: string, pathname: string): boolean {
  return method === "POST" && TURNSTILE_PROTECTED_API_PATHS.has(pathname);
}

// Cloudflare が公開しているテスト用の秘密の値(ダミー)。常に通る・常に失敗する・使用済みを返す。
// テスト用の値の応答はホスト名が example.com になるため、この時だけホスト名を確かめない。
// テスト用の値は必ず通る(または必ず失敗する)値で、Staging・本番では使わない。
const TURNSTILE_TEST_SECRET_KEYS: ReadonlySet<string> = new Set([
  "1x0000000000000000000000000000000AA",
  "2x0000000000000000000000000000000AA",
  "3x0000000000000000000000000000000AA",
]);

export type TurnstileCheckResult =
  | { ok: true }
  | { ok: false; reason: "missing-token" | "rejected" | "unavailable" };

interface SiteverifyResponse {
  success?: boolean;
  hostname?: string;
  "error-codes"?: string[];
}

/**
 * Siteverify で token を確認する。
 * - token が無い・Cloudflare に届かない・応答が不正な時は拒否する(安全側に倒す)。
 * - hostname が返ってきた場合は、このリクエストの host と一致することも確認する。
 */
export async function verifyTurnstileToken(options: {
  token: string | null;
  secret: string;
  requestUrl: URL;
  remoteIp: string | null;
  fetchImpl?: typeof fetch;
}): Promise<TurnstileCheckResult> {
  const { token, secret, requestUrl, remoteIp } = options;
  if (!token) return { ok: false, reason: "missing-token" };

  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);

  let data: SiteverifyResponse;
  try {
    const doFetch = options.fetchImpl ?? fetch;
    const res = await doFetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    data = (await res.json()) as SiteverifyResponse;
  } catch (error) {
    console.error("[turnstile] Siteverify の呼び出しに失敗しました", error);
    return { ok: false, reason: "unavailable" };
  }

  if (data.success !== true) {
    if (data["error-codes"]?.length) {
      console.warn("[turnstile] 確認に失敗しました", data["error-codes"]);
    }
    return { ok: false, reason: "rejected" };
  }
  // テスト用の値の応答はホスト名が example.com になるため、テスト用の値の時だけホスト名を確かめない
  const isTestSecret = TURNSTILE_TEST_SECRET_KEYS.has(secret);
  if (!isTestSecret && data.hostname !== undefined && data.hostname !== requestUrl.hostname) {
    console.warn("[turnstile] 画面の host と一致しません");
    return { ok: false, reason: "rejected" };
  }
  return { ok: true };
}

export const TURNSTILE_FAILED_MESSAGE =
  "ボット対策の確認に失敗しました。画面を読み込み直して、もう一度お試しください";

export const TURNSTILE_UNAVAILABLE_MESSAGE =
  "ボット対策の確認を行えませんでした。しばらく待ってから、もう一度お試しください";

let warnedMissingSecret = false;

/** テスト用: 「無い時のログを一度だけ」の状態を戻す */
export function resetTurnstileWarningForTest(): void {
  warnedMissingSecret = false;
}

/** 秘密の値が設定されていない(binding が無い)時に、一度だけ警告を出す(確認が必要な API は 500 で止める) */
export function warnTurnstileNotConfiguredOnce(): void {
  if (warnedMissingSecret) return;
  warnedMissingSecret = true;
  console.warn("[turnstile] TURNSTILE_SECRET_KEY が無いため、ログインなどの確認が必要な API を 500 で止めています(設定不備)。ローカルではテスト用の値を登録してください");
}
