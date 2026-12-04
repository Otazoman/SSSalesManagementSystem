import { drizzle } from "drizzle-orm/d1";
import { and, inArray, lt } from "drizzle-orm";
import * as logSchema from "../../db/audit-schema";
import type { Env } from "../../types/env";
import { runLogRetentionPurge, type LogPurgeOptions, type LogPurgeResult } from "./log-retention";

/**
 * メール送信の記録(mail_delivery_logs)の保存期間による削除。保存期間は会社設定の mail_log_retention_days(日)。
 * 期間を過ぎた行のうち、送信が終わったもの(SUCCESS・FAILED)だけを消す。
 * PENDING・PROCESSING は送信待ちのキュー(outbox)を兼ねているため、状態にかかわらず消さない。
 */
export const MAIL_LOG_PURGE_ACTION = "MAIL_LOG_PURGE";
export const MAIL_LOG_PURGE_STATUSES = ["SUCCESS", "FAILED"] as const;

export async function purgeExpiredMailLogs(
  env: Pick<Env, "DB_LOG" | "COMPANY_SETTINGS" | "AUDIT_LOG_RETRY_QUEUE">,
  now: Date,
  options: LogPurgeOptions = {},
): Promise<LogPurgeResult> {
  const dbLog = drizzle(env.DB_LOG, { schema: logSchema });
  const table = logSchema.mailDeliveryLogs;
  return runLogRetentionPurge(
    env,
    {
      now,
      settingKey: "mail_log_retention_days",
      action: MAIL_LOG_PURGE_ACTION,
      table: "mail_delivery_logs",
      deleteChunk: async ({ cutoff, chunkSize }) => {
        const oldIds = dbLog
          .select({ id: table.id })
          .from(table)
          .where(and(lt(table.performedAt, cutoff), inArray(table.status, [...MAIL_LOG_PURGE_STATUSES])))
          .limit(chunkSize);
        const result = await dbLog.delete(table).where(inArray(table.id, oldIds)).run();
        return result.meta.changes ?? 0;
      },
    },
    options,
  );
}
