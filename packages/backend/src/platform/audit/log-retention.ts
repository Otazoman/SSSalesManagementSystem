import type { Env } from "../../types/env";
import { getCompanySettings } from "../kv/company-settings-cache";
import { writeSystemAuditLog } from "./write-system-audit-log";

/**
 * ログの保存期間による削除(毎日・Cron)の共通部分。
 * 保存期間は会社設定(KV の config)の項目(日)。null・未設定は無期限で、何も削除しない。
 * 期間を過ぎた行を、1回の DELETE で CHUNK_SIZE 件ずつ消す。1回の実行(1種類の表)で最大 MAX_CHUNKS 回までにし、
 * CPU 時間の上限を超えないようにする(残りは翌日の実行で消える)。
 * 1回以上削除できた時だけ、監査ログに「削除の記録」(action は表ごとに別)の行を1つ書く。
 */
export const LOG_PURGE_CHUNK_SIZE = 500;
export const LOG_PURGE_MAX_CHUNKS = 20;
export const LOG_PURGE_RECORD_ID = "RETENTION_POLICY";

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_RETENTION_DAYS = 1;
const MAX_RETENTION_DAYS = 3650;

export type RetentionSettingKey = "audit_log_retention_days" | "mail_log_retention_days" | "otp_log_retention_days";

export interface LogPurgeOptions {
  chunkSize?: number;
  maxChunks?: number;
}

export interface LogPurgeResult {
  /** skipped: 保存期間が無期限・未設定。completed: 期間を過ぎた行を全て消した。partial: 1回の上限まで消し、残りがある */
  status: "skipped" | "completed" | "partial";
  retentionDays: number | null;
  deletedCount: number;
  /** 削除の基準日時(この日時より前の行を消す)。skipped の時は null */
  before: string | null;
}

/** 1回の削除(chunkSize 件まで)を行い、消した件数を返す。cutoff より前の行(表ごとの条件を含む)を対象にする */
export type ChunkDelete = (window: { cutoff: Date; now: Date; chunkSize: number }) => Promise<number>;

/** 会社設定の値を、保存期間(日)として解釈する。未設定・null・範囲外の時は null(=削除しない) */
export function parseRetentionDays(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const days = typeof value === "string" ? Number(value.trim()) : value;
  if (typeof days !== "number" || !Number.isInteger(days) || days < MIN_RETENTION_DAYS || days > MAX_RETENTION_DAYS) {
    console.warn(`保存期間の設定が不正なため、削除しません(設定値: ${String(value)})`);
    return null;
  }
  return days;
}

/**
 * 会社設定の保存期間に従って、1種類の表から古い行を削除する共通の入口。
 * now を引数で受け取るため、テストでは固定した時刻を使える。
 * 削除の途中で失敗した場合は例外をそのまま投げる(削除済みの行は戻らないが、残りは次回の実行で消える)。
 */
export async function runLogRetentionPurge(
  env: Pick<Env, "COMPANY_SETTINGS" | "DB_LOG" | "AUDIT_LOG_RETRY_QUEUE">,
  args: {
    now: Date;
    settingKey: RetentionSettingKey;
    /** 削除の記録(監査ログ)の action */
    action: string;
    /** 対象の表の名前(監査ログの tableName と newValues.table に入れる) */
    table: string;
    deleteChunk: ChunkDelete;
  },
  options: LogPurgeOptions = {},
): Promise<LogPurgeResult> {
  const chunkSize = options.chunkSize ?? LOG_PURGE_CHUNK_SIZE;
  const maxChunks = options.maxChunks ?? LOG_PURGE_MAX_CHUNKS;

  const settings = await getCompanySettings(env.COMPANY_SETTINGS);
  const retentionDays = parseRetentionDays(settings?.[args.settingKey]);
  if (retentionDays === null) {
    return { status: "skipped", retentionDays: null, deletedCount: 0, before: null };
  }

  const { now } = args;
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  let deletedCount = 0;
  let lastChunkFull = false;
  for (let i = 0; i < maxChunks; i++) {
    const changes = await args.deleteChunk({ cutoff, now, chunkSize });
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
        action: args.action,
        tableName: args.table,
        recordId: LOG_PURGE_RECORD_ID,
        newValues: { retentionDays, deletedCount, before, table: args.table },
      },
      now,
    );
  }

  console.log(
    `${args.table} の削除: 保存期間 ${retentionDays} 日・基準日時 ${before} より前の ${deletedCount} 件を削除${hasMore ? "(上限に達したため、残りは次回の実行で削除)" : ""}`,
  );
  return { status: hasMore ? "partial" : "completed", retentionDays, deletedCount, before };
}
