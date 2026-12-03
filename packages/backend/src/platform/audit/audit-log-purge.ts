import { drizzle } from "drizzle-orm/d1";
import { inArray, lt } from "drizzle-orm";
import * as logSchema from "../../db/audit-schema";
import type { Env } from "../../types/env";
import { runLogRetentionPurge, type LogPurgeOptions, type LogPurgeResult } from "./log-retention";

/**
 * 監査ログの保存期間による削除(毎日・Cron)。保存期間は会社設定の audit_log_retention_days(日)。
 * 期間を過ぎた行(performed_at < 今 - 期間)を、行ごとに削除する。共通の処理は log-retention.ts。
 */
export const AUDIT_LOG_PURGE_CRON = "0 18 * * *"; // 毎日 18:00 UTC = 03:00 JST(wrangler.jsonc の triggers.crons と同じ値)
export const AUDIT_LOG_PURGE_ACTION = "AUDIT_LOG_PURGE";

export type AuditLogPurgeResult = LogPurgeResult;

/**
 * 期間を過ぎた監査ログを削除する。now を引数で受け取るため、テストでは固定した時刻を使える。
 */
export async function purgeExpiredAuditLogs(
  env: Pick<Env, "DB_LOG" | "COMPANY_SETTINGS" | "AUDIT_LOG_RETRY_QUEUE">,
  now: Date,
  options: LogPurgeOptions = {},
): Promise<AuditLogPurgeResult> {
  const dbLog = drizzle(env.DB_LOG, { schema: logSchema });
  const table = logSchema.auditLogs;
  return runLogRetentionPurge(
    env,
    {
      now,
      settingKey: "audit_log_retention_days",
      action: AUDIT_LOG_PURGE_ACTION,
      table: "audit_logs",
      deleteChunk: async ({ cutoff, chunkSize }) => {
        const oldIds = dbLog
          .select({ id: table.id })
          .from(table)
          .where(lt(table.performedAt, cutoff))
          .limit(chunkSize);
        const result = await dbLog.delete(table).where(inArray(table.id, oldIds)).run();
        return result.meta.changes ?? 0;
      },
    },
    options,
  );
}
