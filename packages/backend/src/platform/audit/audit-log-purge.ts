import { drizzle } from "drizzle-orm/d1";
import { inArray, lt } from "drizzle-orm";
import * as logSchema from "../../db/audit-schema";
import type { Env } from "../../types/env";
import { getCompanySettings } from "../kv/company-settings-cache";
import { writeSystemAuditLog } from "./write-system-audit-log";

/**
 * 監査ログの保存期間による削除(毎日・Cron)。
 * 保存期間は会社設定(KV の config)の audit_log_retention_days(日)。null・未設定は無期限で、何も削除しない。
 * 期間を過ぎた行(performed_at < 今 - 期間)を、1回の DELETE で CHUNK_SIZE 件ずつ消す。
 * 1回の実行で最大 MAX_CHUNKS 回までにし、CPU 時間の上限を超えないようにする(残りは翌日の実行で消える)。
 * 1回以上削除できた時だけ、監査ログに AUDIT_LOG_PURGE の行を1つ書く。
 */
export const AUDIT_LOG_PURGE_CRON = "0 18 * * *"; // 毎日 18:00 UTC = 03:00 JST(wrangler.jsonc の triggers.crons と同じ値)
export const AUDIT_LOG_PURGE_ACTION = "AUDIT_LOG_PURGE";
export const AUDIT_LOG_PURGE_RECORD_ID = "RETENTION_POLICY";
export const AUDIT_LOG_PURGE_CHUNK_SIZE = 500;
export const AUDIT_LOG_PURGE_MAX_CHUNKS = 20;

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_RETENTION_DAYS = 1;
const MAX_RETENTION_DAYS = 3650;

export interface AuditLogPurgeResult {
  /** skipped: 保存期間が無期限・未設定。completed: 期間を過ぎた行を全て消した。partial: 1回の上限まで消し、残りがある */
  status: "skipped" | "completed" | "partial";
  retentionDays: number | null;
  deletedCount: number;
  /** 削除の基準日時(この日時より前の行を消す)。skipped の時は null */
  before: string | null;
}

/** 会社設定の値を、保存期間(日)として解釈する。未設定・null・範囲外の時は null(=削除しない) */
export function parseRetentionDays(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const days = typeof value === "string" ? Number(value.trim()) : value;
  if (typeof days !== "number" || !Number.isInteger(days) || days < MIN_RETENTION_DAYS || days > MAX_RETENTION_DAYS) {
    console.warn(`監査ログの保存期間の設定が不正なため、削除しません(設定値: ${String(value)})`);
    return null;
  }
  return days;
}

/**
 * 期間を過ぎた監査ログを削除する。now を引数で受け取るため、テストでは固定した時刻を使える。
 * 削除の途中で失敗した場合は例外をそのまま投げる(削除済みの行は戻らないが、残りは次回の実行で消える)。
 */
export async function purgeExpiredAuditLogs(
  env: Pick<Env, "DB_LOG" | "COMPANY_SETTINGS" | "AUDIT_LOG_RETRY_QUEUE">,
  now: Date,
  options: { chunkSize?: number; maxChunks?: number } = {},
): Promise<AuditLogPurgeResult> {
  const chunkSize = options.chunkSize ?? AUDIT_LOG_PURGE_CHUNK_SIZE;
  const maxChunks = options.maxChunks ?? AUDIT_LOG_PURGE_MAX_CHUNKS;

  const settings = await getCompanySettings(env.COMPANY_SETTINGS);
  const retentionDays = parseRetentionDays(settings?.audit_log_retention_days);
  if (retentionDays === null) {
    return { status: "skipped", retentionDays: null, deletedCount: 0, before: null };
  }

  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  const dbLog = drizzle(env.DB_LOG, { schema: logSchema });
  const table = logSchema.auditLogs;

  let deletedCount = 0;
  let lastChunkFull = false;
  for (let i = 0; i < maxChunks; i++) {
    const oldIds = dbLog
      .select({ id: table.id })
      .from(table)
      .where(lt(table.performedAt, cutoff))
      .limit(chunkSize);
    const result = await dbLog.delete(table).where(inArray(table.id, oldIds)).run();
    const changes = result.meta.changes ?? 0;
    deletedCount += changes;
    lastChunkFull = changes >= chunkSize;
    if (!lastChunkFull) break;
  }
  const hasMore = lastChunkFull;
  const before = cutoff.toISOString();

  if (deletedCount > 0) {
    await writeSystemAuditLog(
      env,
      {
        action: AUDIT_LOG_PURGE_ACTION,
        tableName: "audit_logs",
        recordId: AUDIT_LOG_PURGE_RECORD_ID,
        newValues: { retentionDays, deletedCount, before },
      },
      now,
    );
  }

  console.log(
    `監査ログの削除: 保存期間 ${retentionDays} 日・基準日時 ${before} より前の ${deletedCount} 件を削除${hasMore ? "(上限に達したため、残りは次回の実行で削除)" : ""}`,
  );
  return { status: hasMore ? "partial" : "completed", retentionDays, deletedCount, before };
}

/** Cron から呼ぶ入口。例外は握りつぶしてログに出す(他の Cron の処理と ctx.waitUntil を巻き込まないため) */
export async function runScheduledAuditLogPurge(
  env: Pick<Env, "DB_LOG" | "COMPANY_SETTINGS" | "AUDIT_LOG_RETRY_QUEUE">,
  now: Date = new Date(),
): Promise<void> {
  try {
    await purgeExpiredAuditLogs(env, now);
  } catch (err) {
    console.error("監査ログの削除に失敗しました:", err);
  }
}
