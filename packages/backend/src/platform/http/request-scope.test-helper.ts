import type { Env } from "../../types/env";
import { createDb } from "../db/create-db";
import type { RequestScope } from "./request-scope";

/**
 * テスト用の RequestScope。c を使わず、渡した env の D1(業務DB)に書き込む。
 * 操作者は固定値(既定 "TEST_OPERATOR")、監査ログは何もしない(await 版も同じ)、FormData は使えない(使うテストは自分で作る)。
 */
export function createTestRequestScope(
  env: Env,
  opts: { operatorId?: string } = {},
): RequestScope {
  const operatorId = opts.operatorId ?? "TEST_OPERATOR";
  return {
    env,
    db: createDb(env.DB),
    operatorId: async () => operatorId,
    readFormData: async () => {
      throw new Error("テスト用の RequestScope では readFormData は使えません");
    },
    recordAudit: () => {},
    recordAuditNow: async () => {},
    recordAuditsNow: async () => {},
  };
}
