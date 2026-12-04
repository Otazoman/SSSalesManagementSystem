// 認証まわり(ログイン前の API)への、IP ごとの回数の制限(Workers Rate Limiting の binding)。
// 使うのは Frontend Worker(proxy.ts)だけ。Backend は公開していないため、ここで止める。
//
// - 回数は「リクエストの回数」を数える(失敗・成功は区別しない)。Cloudflare の場所(データセンター)ごとに数える。
// - キーは CF-Connecting-IP(Cloudflare が付ける接続元 IP)だけを使う。X-Forwarded-For は利用者が偽れるため使わない。
// - binding が無い時(ローカル開発・テスト)は制限しない(proxy.ts 側で一度だけログに出す)。
// - binding の limit() が失敗した時は、ログイン自体を止めないよう通す(fail open)。

/** Workers Rate Limiting の binding の最小の形(wrangler.jsonc の "ratelimits" の名前で env に入る) */
export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** 接続元 IP を読むのに必要な最小の形(Worker の Request と DOM の Request の両方を受けるため) */
export interface RequestLike {
  headers: { get(name: string): string | null };
}

/** 制限の種類。wrangler.jsonc の binding 名(RATE_LIMIT_AUTH など)に対応する */
export type RateLimitBindingName = "RATE_LIMIT_AUTH" | "RATE_LIMIT_SENSITIVE";

export interface RateLimitRule {
  /** 制限の単位(キーの先頭に付ける。同じ binding でも、ここが違えば別々に数える) */
  group: string;
  /** 使う binding(回数の上限は wrangler.jsonc 側で決まる) */
  binding: RateLimitBindingName;
}

// 上限(wrangler.jsonc.example の ratelimits と揃える):
//   RATE_LIMIT_AUTH:      10 回 / 60 秒 … ログイン・OTP の確認・取引先の OTP 確認
//   RATE_LIMIT_SENSITIVE:  5 回 / 60 秒 … OTP の再送・パスワード再設定の依頼・初期管理者の登録・取引先の OTP 送信
const AUTH: RateLimitBindingName = "RATE_LIMIT_AUTH";
const SENSITIVE: RateLimitBindingName = "RATE_LIMIT_SENSITIVE";

const EXACT_RULES: Readonly<Record<string, RateLimitRule>> = {
  "/api/auth/login": { group: "login", binding: AUTH },
  "/api/auth/login/otp/verify": { group: "otp-verify", binding: AUTH },
  "/api/auth/login/otp/resend": { group: "otp-resend", binding: SENSITIVE },
  "/api/users/forgot-password": { group: "forgot-password", binding: SENSITIVE },
  "/api/users/setup-admin": { group: "setup-admin", binding: SENSITIVE },
};

/**
 * パスに対する制限の種類を返す。制限しないパスなら null。
 * 取引先向けの OTP ダウンロード(/api/<機能>/download-request/<id>・download-verify/<id>)は、
 * 依頼(request)は SENSITIVE、確認(verify)は AUTH で数える。
 */
export function rateLimitRuleFor(pathname: string): RateLimitRule | null {
  const exact = EXACT_RULES[pathname];
  if (exact) return exact;
  if (!pathname.startsWith("/api/")) return null;
  if (pathname.includes("/download-request/")) {
    return { group: "download-request", binding: SENSITIVE };
  }
  if (pathname.includes("/download-verify/")) {
    return { group: "download-verify", binding: AUTH };
  }
  return null;
}

/** 制限に掛かった時の応答の Retry-After(秒)。上限の期間(60秒)と同じ */
export const RATE_LIMIT_RETRY_AFTER_SECONDS = 60;

export const RATE_LIMIT_MESSAGE =
  "短時間にリクエストが多すぎます。しばらく待ってから、もう一度お試しください";

/** 制限の対象の接続元 IP(CF-Connecting-IP のみ)。無ければ共通の "unknown" にまとめる */
export function clientIpFor(request: RequestLike): string {
  return request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
}

let warnedMissingBinding = false;

/**
 * 制限に掛かったら 429 の応答を返す。掛からなければ null。
 * binding が無い時は何もせず null を返す(ローカル開発・テスト)。
 */
export async function checkRateLimit(
  request: RequestLike,
  pathname: string,
  bindings: Partial<Record<RateLimitBindingName, RateLimitBinding | undefined>>,
): Promise<Response | null> {
  const rule = rateLimitRuleFor(pathname);
  if (!rule) return null;

  const binding = bindings[rule.binding];
  if (!binding) {
    if (!warnedMissingBinding) {
      warnedMissingBinding = true;
      console.warn(`[rate-limit] ${rule.binding} が無いため、回数の制限をしません(ローカル開発・テスト)`);
    }
    return null;
  }

  let allowed = true;
  try {
    const result = await binding.limit({ key: `${rule.group}:${clientIpFor(request)}` });
    allowed = result.success;
  } catch (error) {
    console.error("[rate-limit] 回数の確認に失敗したため、このリクエストは通します", error);
    return null;
  }
  if (allowed) return null;

  return new Response(
    JSON.stringify({ success: false, message: RATE_LIMIT_MESSAGE }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": String(RATE_LIMIT_RETRY_AFTER_SECONDS),
      },
    },
  );
}

/** テスト用: 「無い時のログを一度だけ」の状態を戻す */
export function resetRateLimitWarningForTest(): void {
  warnedMissingBinding = false;
}
