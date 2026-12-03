import { logAuditEvent } from "../audit/log-audit-event";
import { writeAuditLogs } from "../audit/audit-logger";
import type { AppContext } from "./app-context";
import type { Env } from "../../types/env";
import { createDb, type AppDb } from "../db/create-db";

/** writeAuditLogs と同じ、1件分の監査ログの内容 */
export type AuditLogEntry = {
  action: string;
  tableName: string;
  recordId: string;
  oldValues?: unknown;
  newValues?: unknown;
};

/**
 * 1リクエストの間だけ使う、service が必要とする値の入れ物(19-07 案B・19-08 案C の試作)。
 * service は Hono の Context(c)を受け取らず、この型だけを受け取る。
 * ルーターで1回だけ作る(createRequestScope)。service へはコンストラクタで渡す。
 */
export interface RequestScope {
  /** Worker の環境(バインディング)。読み取りだけに使う */
  readonly env: Env;
  /** 業務DB(c.env.DB)の Drizzle インスタンス。書き込みを1回の batch にまとめる時の実行先(recordWritesForBatch に渡す) */
  readonly db: AppDb;
  /** 操作者の employeeNumber(セッションの実ユーザー優先・無ければフォールバック)。呼ばれた時に初めて解決する */
  operatorId(): Promise<string>;
  /** リクエストの multipart/form-data(CSV 取込)。呼ばれた時に初めて読む */
  readFormData(): Promise<FormData>;
  /** 監査ログをレスポンスの後に書き込む(c.executionCtx.waitUntil に登録する)。監査ログの内容は logAuditEvent と同じ */
  recordAudit(
    action: string,
    tableName: string,
    recordId: string,
    oldValues?: unknown,
    newValues?: unknown,
  ): void;
  /** 監査ログを、呼び出し元が await する形で書き込む(今までの `await logAuditEvent(c, ...)` と同じ。書き込みが終わってから戻る) */
  recordAuditNow(
    action: string,
    tableName: string,
    recordId: string,
    oldValues?: unknown,
    newValues?: unknown,
  ): Promise<void>;
  /**
   * 複数件の監査ログを、呼び出し元が await する形でまとめて書き込む(今までの `await writeAuditLogs(c, entries, force)` と同じ)。
   * forceAuditEnabled を渡すと、会社設定の確認を省いてその値で書く(CSV 一括登録が最初に読んだ値を使う時)
   */
  recordAuditsNow(entries: ReadonlyArray<AuditLogEntry>, forceAuditEnabled?: boolean): Promise<void>;
}

/**
 * RequestScope を作る。c から取る値はここでだけ読み、service には渡さない。
 * resolveOperatorId は呼び出し元(ルーター)が渡す。操作者の解決にはリポジトリ(db)が要るため。
 */
export function createRequestScope(
  c: AppContext,
  resolveOperatorId: () => Promise<string>,
): RequestScope {
  return {
    env: c.env,
    db: createDb(c.env.DB),
    operatorId: resolveOperatorId,
    readFormData: () => c.req.formData(),
    recordAudit(action, tableName, recordId, oldValues, newValues) {
      // 評価の順序は今までの `c.executionCtx.waitUntil(logAuditEvent(...))` と同じ(executionCtx が無い時は logAuditEvent を呼ばない)
      c.executionCtx.waitUntil(
        logAuditEvent(c, action, tableName, recordId, oldValues, newValues),
      );
    },
    async recordAuditNow(action, tableName, recordId, oldValues, newValues) {
      await logAuditEvent(c, action, tableName, recordId, oldValues, newValues);
    },
    async recordAuditsNow(entries, forceAuditEnabled) {
      await writeAuditLogs(c, entries, forceAuditEnabled);
    },
  };
}
