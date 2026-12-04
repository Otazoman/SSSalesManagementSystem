import { drizzle } from "drizzle-orm/d1";
import * as logSchema from "../../db/audit-schema";
import { enqueueAuditLogRetry, type AuditLogRow } from "../../queue/audit-log-retry";
import type { Env } from "../../types/env";
import { getAuditRequestInfo } from "./audit-request-info";
import { redactAuditValues } from "./audit-redact";

/**
 * リクエストが無い処理(Cron など)から、システムの操作を監査ログに1行書く。
 * writeAuditLog と違い、セッション(cookie)を読まない・会社設定の有効フラグを見ない(必ず書く)。
 * 実行者は "SYSTEM"、リクエストの情報は null。書き込みに失敗した時は、writeAuditLog と同じくやり直しのキューに入れる。
 */
export async function writeSystemAuditLog(
  env: Pick<Env, "DB_LOG" | "AUDIT_LOG_RETRY_QUEUE">,
  entry: { action: string; tableName: string; recordId: string; newValues?: unknown },
  performedAt: Date = new Date(),
): Promise<void> {
  const row: AuditLogRow = {
    id: crypto.randomUUID(),
    userId: "SYSTEM",
    action: entry.action,
    tableName: entry.tableName,
    recordId: entry.recordId,
    oldValues: null,
    newValues: entry.newValues ? JSON.stringify(redactAuditValues(entry.newValues)) : null,
    performedAt,
    ...getAuditRequestInfo(undefined),
  };
  try {
    const logDb = drizzle(env.DB_LOG, { schema: logSchema });
    await logDb.insert(logSchema.auditLogs).values(row);
  } catch (err) {
    await enqueueAuditLogRetry(env, [row], err);
  }
}
