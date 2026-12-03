import type { AppContext } from "../http/app-context";

/** 監査ログに残すリクエストの情報(TSK-019 段階C)。リクエストが無い処理(キュー・Cron など)では全て null */
export interface AuditRequestInfo {
  ipAddress: string | null;
  userAgent: string | null;
  requestMethod: string | null;
  requestPath: string | null;
}

const MAX_TEXT_LENGTH = 512;

function truncate(value: string | undefined | null): string | null {
  if (!value) return null;
  return value.length > MAX_TEXT_LENGTH ? value.slice(0, MAX_TEXT_LENGTH) : value;
}

/**
 * 接続元 IP の取り方は auth-login.service.ts と同じ(CF-Connecting-IP、無ければ X-Forwarded-For)。
 * 監査ログは IP を残すだけなので、ログイン処理の UNKNOWN_IP の代わりに null を入れる
 */
export function getAuditRequestInfo(c: AppContext | undefined): AuditRequestInfo {
  const req = c?.req;
  if (!req) {
    return { ipAddress: null, userAgent: null, requestMethod: null, requestPath: null };
  }
  const ip = req.header?.("CF-Connecting-IP") || req.header?.("X-Forwarded-For");
  return {
    ipAddress: truncate(ip),
    userAgent: truncate(req.header?.("User-Agent")),
    requestMethod: truncate(req.method),
    // path はパスのみ(クエリ文字列は含めない。クエリには ID やトークンが入りうるため)
    requestPath: truncate(req.path),
  };
}
