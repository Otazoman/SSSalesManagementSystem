// 163箇所に散らばる生fetch()呼び出しの共通口。
// `credentials: "include"`の付与漏れ（既存で最低12箇所確認）・エラー整形（`data.message`、
// 無ければdefaultErrorMessageでErrorを投げる既存パターン）を一本化する。
// BUG-041: API のエラー応答は全て`{ success: false, message }`にそろえたため、`data.error`は見ない。

export interface ApiFetchOptions extends Omit<RequestInit, "body" | "credentials"> {
  /** JSON bodyとして送信したいオブジェクト。指定するとContent-Type: application/jsonが自動付与される */
  json?: unknown;
  /** FormData等、JSON化せずそのまま送りたい場合はこちらを使う（Content-Typeは自動付与しない） */
  body?: BodyInit | null;
  /** レスポンスがエラー、かつbodyにmessageが無い場合のフォールバックメッセージ */
  defaultErrorMessage?: string;
}

/**
 * 既存コード全体で繰り返されている
 * 「fetch → !res.ok なら data.message を使って throw new Error(...)」パターンの共通実装。
 * レスポンスはJSONを想定（CSVダウンロード等バイナリ応答はこの関数を使わず個別に扱う）。
 */
export async function apiFetch<T = unknown>(
  url: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const { json, body, defaultErrorMessage = "処理に失敗しました", headers, ...rest } = options;

  const finalHeaders = new Headers(headers);
  let finalBody = body;
  if (json !== undefined) {
    finalHeaders.set("Content-Type", "application/json");
    finalBody = JSON.stringify(json);
  }

  const res = await fetch(url, {
    ...rest,
    headers: finalHeaders,
    body: finalBody,
    credentials: "include",
  });

  const contentType = res.headers.get("Content-Type") || "";
  const data = contentType.includes("application/json")
    ? await res.json().catch(() => null)
    : null;

  if (!res.ok) {
    const body = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
    const message = typeof body?.message === "string" ? body.message : defaultErrorMessage;
    // 初回のパスワードの変更が済んでいない時は、変更の画面へ移す(下の throw で呼び出し元は止まる)
    if (res.status === 403 && body?.code === "PASSWORD_CHANGE_REQUIRED") goToPasswordChangePage();
    throw new Error(message);
  }

  return data as T;
}

const PASSWORD_CHANGE_PATH = "/force-password-change";

/** 初回のパスワードの変更の画面へ移す(ブラウザでのみ動き、すでにその画面なら何もしない) */
export function goToPasswordChangePage(): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname === PASSWORD_CHANGE_PATH) return;
  // 画面の状態(前の画面のデータ)を残さないよう、ページを読み直して移す(router ではなく通常の移動)
  window.location.href = new URL(PASSWORD_CHANGE_PATH, window.location.origin).href;
}

// ==========================================
// 失敗した応答のエラー(HTTP のステータスを持つ)。認証・権限の読み込み(swr-provider.tsx の swrAuthFetcher)が使う。
// 401 でログイン画面へ移る、初回のパスワードの変更の判定などに使う。
// 同じ URL の読み込みの鮮度(30秒)は SWR の dedupingInterval で行う(swr-presets.ts・各 data の hook を参照)。
// ==========================================

/** 失敗した応答のエラー(HTTP のステータスを持つ。401 でログイン画面へ移る、などの判定に使う) */
export class ApiFetchError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** 応答の code(例: PASSWORD_CHANGE_REQUIRED)。無い応答では undefined */
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiFetchError";
  }
}
