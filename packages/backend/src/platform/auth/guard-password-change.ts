import type { Next } from "hono";
import { getSession } from "./get-session";
import { isPublicPath } from "./guard-revoked-sessions";
import type { AppContext } from "../http/app-context";

// 初回のパスワードの変更が必要なユーザー(セッションの mustChangePassword)が、変更の前に使ってよいAPI。
// ログイン前に使うAPI(isPublicPath)のほかに、変更の画面が使うものだけを列挙する。
const PASSWORD_CHANGE_ALLOWED = [
  { method: "GET", path: "/api/auth/profile" }, // 画面の情報(本人・変更が必要かの確認)
  { method: "POST", path: "/api/users/change-password" }, // パスワードの変更
  { method: "POST", path: "/api/auth/logout" }, // ログアウト
  { method: "GET", path: "/api/company-settings" }, // パスワードのルールの説明
];

function isPasswordChangeAllowed(method: string, path: string): boolean {
  return PASSWORD_CHANGE_ALLOWED.some((rule) => rule.method === method && rule.path === path);
}

// 初回のパスワードの変更が済むまで、業務のAPIを403で止める(フロントは /force-password-change へ移す)。
// 判定は署名付きcookieの中身だけで行う(DB・KVは読まない)。sessionGuard の後に登録すること。
export async function guardPasswordChange(c: AppContext, next: Next) {
  if (c.req.method === "OPTIONS") return next();

  const session = await getSession(c);
  if (session?.mustChangePassword !== true) return next();
  if (isPublicPath(c.req.path) || isPasswordChangeAllowed(c.req.method, c.req.path)) return next();

  return c.json(
    {
      success: false,
      code: "PASSWORD_CHANGE_REQUIRED",
      message: "初回のパスワードの変更が必要です。パスワードを変更してください",
    },
    403,
  );
}
