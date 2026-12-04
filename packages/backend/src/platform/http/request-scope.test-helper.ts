import type { Env } from "../../types/env";
import { createDb } from "../db/create-db";
import type { RequestScope } from "./request-scope";
import type { SessionPayload } from "../auth/session-token";

/**
 * テスト用の RequestScope。c を使わず、渡した env の D1(業務DB)に書き込む。
 * 操作者は固定値(既定 "TEST_OPERATOR")、監査ログは何もしない(await 版も同じ)、FormData は使えない(使うテストは自分で作る)。
 * セッションは opts.session(既定 null)、URL は opts.requestUrl(既定 "http://localhost/")、ヘッダーは opts.headers。
 * 実行環境(executionCtx)は無い扱い(hasExecutionContext = false・waitUntil は例外)。
 */
export function createTestRequestScope(
  env: Env,
  opts: {
    operatorId?: string;
    session?: SessionPayload | null;
    requestUrl?: string;
    headers?: Record<string, string>;
  } = {},
): RequestScope {
  const operatorId = opts.operatorId ?? "TEST_OPERATOR";
  const session = opts.session ?? null;
  const headers = opts.headers ?? {};
  return {
    env,
    db: createDb(env.DB),
    operatorId: async () => operatorId,
    readFormData: async () => {
      throw new Error("テスト用の RequestScope では readFormData は使えません");
    },
    session: async () => session,
    requestUrl: opts.requestUrl ?? "http://localhost/",
    requestHeader: (name) =>
      Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1],
    hasExecutionContext: false,
    waitUntil: () => {
      throw new Error("テスト用の RequestScope では waitUntil は使えません");
    },
    recordAudit: () => {},
    recordAuditNow: async () => {},
    recordAuditsNow: async () => {},
  };
}
