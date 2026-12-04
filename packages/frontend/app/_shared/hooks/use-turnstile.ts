"use client";

// Cloudflare Turnstile(ボット対策)の画面側。ログイン・パスワード再設定・初期管理者の登録の画面で使う。
// - サイトキーは公開してよい値のため、ビルド時の環境変数 NEXT_PUBLIC_TURNSTILE_SITE_KEY から読む。
//   未設定(ローカル開発)の時は、ウィジェットを出さず、ヘッダーも付けない(サーバーも確認しない)。
// - 確認の token は1回だけ使える。送信のたびに reset() で作り直す。
// - token はヘッダー cf-turnstile-response で送る(リクエストの本文は変えない)。

import { useCallback, useRef, useState } from "react";
import { TURNSTILE_TOKEN_HEADER } from "../security/turnstile";

const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export const TURNSTILE_NOT_READY_MESSAGE =
  "ボット対策の確認が終わっていません。確認欄が完了してから、もう一度お試しください";

export const TURNSTILE_SCRIPT_ERROR_MESSAGE =
  "ボット対策の確認を読み込めませんでした。画面を読み込み直してください";

interface TurnstileRenderOptions {
  sitekey: string;
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
}

interface TurnstileApi {
  render(element: HTMLElement, options: TurnstileRenderOptions): string;
  reset(widgetId?: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = TURNSTILE_SCRIPT_URL;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptPromise = null;
        script.remove();
        reject(new Error(TURNSTILE_SCRIPT_ERROR_MESSAGE));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

export interface TurnstileState {
  /** サイトキーが設定されているか(false の時はウィジェットを出さない) */
  enabled: boolean;
  /** ウィジェットを置く要素に付ける ref(enabled の時だけ要素を置く) */
  containerRef: (element: HTMLDivElement | null) => void;
  /** 送信に付けるヘッダー。確認が済んでいない時は null(送信しない) */
  getHeaders: () => Record<string, string> | null;
  /** 送信の後に呼ぶ。token を捨てて、ウィジェットを作り直す */
  reset: () => void;
  /** 確認の部品(Turnstile の script)を読み込めなかったか */
  scriptError: boolean;
}

export function useTurnstile(): TurnstileState {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
  const enabled = siteKey !== "";
  const tokenRef = useRef<string | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [scriptError, setScriptError] = useState(false);

  // 要素が付いた時(画面の表示・再表示の時)にウィジェットを描画する。外れた時は何もしない
  const containerRef = useCallback(
    (element: HTMLDivElement | null) => {
      if (!enabled || !element) return;
      loadTurnstileScript()
        .then(() => {
          if (!element.isConnected || !window.turnstile) return;
          tokenRef.current = null;
          widgetIdRef.current = window.turnstile.render(element, {
            sitekey: siteKey,
            callback: (token) => {
              tokenRef.current = token;
            },
            "expired-callback": () => {
              tokenRef.current = null;
            },
            "error-callback": () => {
              tokenRef.current = null;
            },
          });
        })
        .catch(() => setScriptError(true));
    },
    [enabled, siteKey],
  );

  const getHeaders = (): Record<string, string> | null => {
    if (!enabled) return {};
    return tokenRef.current ? { [TURNSTILE_TOKEN_HEADER]: tokenRef.current } : null;
  };

  const reset = () => {
    tokenRef.current = null;
    if (!enabled || !widgetIdRef.current || !window.turnstile) return;
    try {
      window.turnstile.reset(widgetIdRef.current);
    } catch {
      // 画面から外れたウィジェットは作り直せないため、次に表示された時に描画し直す
    }
  };

  return { enabled, containerRef, getHeaders, reset, scriptError };
}
