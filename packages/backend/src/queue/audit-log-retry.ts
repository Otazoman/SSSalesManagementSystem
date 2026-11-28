import { drizzle } from "drizzle-orm/d1";
import * as logSchema from "../db/audit-schema";
import type { Env } from "../types/env";

/**
 * TSK-017: 監査ログ(DB_LOG の audit_logs)の書き込みに失敗した時に、Cloudflare Queues に入れてやり直す。
 * 書き込みは今までどおり直接行い、失敗した時だけキュー(AUDIT_LOG_RETRY_QUEUE)に入れる(キューの1日の上限に当たらないように)。
 * キューを受け取る処理(handleAuditLogRetryBatch)が書き込みをやり直し、wrangler.jsonc の max_retries 回失敗したメッセージは
 * dead letter queue に移る(無料プランは24時間保存)。
 * 同じ監査ログを二重に書かないよう、ID は最初の書き込みと同じものを使い、既にあれば書かない
 */
export type AuditLogRow = typeof logSchema.auditLogs.$inferInsert;

/**
 * キューの名前の基本(infra/terraform の cloudflare-resources と wrangler.jsonc.example と揃える。staging は末尾に -staging)。
 * dead letter queue は名前で見分ける
 */
export const AUDIT_LOG_RETRY_QUEUE_NAME = "my-erp-audit-log-retry";
export const AUDIT_LOG_DEAD_LETTER_QUEUE_NAME = "my-erp-audit-log-failed";

export function isAuditLogDeadLetterQueue(queueName: string): boolean {
  return queueName.startsWith(AUDIT_LOG_DEAD_LETTER_QUEUE_NAME);
}

/** キューのメッセージ(Date は送れないため、日時は ISO 形式の文字列にする) */
export type AuditLogRetryMessage = Omit<AuditLogRow, "performedAt"> & { performedAt: string };

function toMessage(row: AuditLogRow): AuditLogRetryMessage {
  return { ...row, performedAt: new Date(row.performedAt as Date).toISOString() };
}

/** 書き込みに失敗した監査ログを、やり直しのキューに入れる。キューが無い・入れられない時は、今までどおりログに出すだけ */
export async function enqueueAuditLogRetry(env: Partial<Env> | undefined, rows: AuditLogRow[], cause: unknown): Promise<void> {
  console.error("⚠️ 監査ログ隔離データベースへの書き込みに失敗しました:", cause);
  const queue = env?.AUDIT_LOG_RETRY_QUEUE;
  if (!queue || rows.length === 0) return;
  try {
    // sendBatch は1回100件まで
    for (let i = 0; i < rows.length; i += 100) {
      await queue.sendBatch(rows.slice(i, i + 100).map((row) => ({ body: toMessage(row) })));
    }
  } catch (err) {
    console.error("⚠️ 監査ログのやり直しのキューに入れられませんでした:", err, JSON.stringify(rows.map(toMessage)));
  }
}

/** やり直しのキューを受け取る処理。まとめて1回の batch で書き込み、失敗したら全てやり直す(既にある ID は書かない) */
export async function handleAuditLogRetryBatch(batch: MessageBatch<AuditLogRetryMessage>, env: Env): Promise<void> {
  if (batch.messages.length === 0) return;
  const logDb = drizzle(env.DB_LOG, { schema: logSchema });
  const statements = batch.messages.map((message) =>
    logDb
      .insert(logSchema.auditLogs)
      .values({ ...message.body, performedAt: new Date(message.body.performedAt) })
      .onConflictDoNothing({ target: logSchema.auditLogs.id }),
  );
  try {
    await logDb.batch(statements as [(typeof statements)[number], ...typeof statements]);
    batch.ackAll();
  } catch (err) {
    console.error(`⚠️ 監査ログの書き込みのやり直しに失敗しました(${batch.messages.length}件。後でもう一度やり直します):`, err);
    batch.retryAll();
  }
}

/** dead letter queue(やり直しても書けなかった監査ログ)を受け取る処理。内容をログに残す(Workers Logs で探せるように) */
export async function handleAuditLogDeadLetterBatch(batch: MessageBatch<AuditLogRetryMessage>): Promise<void> {
  for (const message of batch.messages) {
    console.error("🚨 監査ログを書き込めませんでした(やり直しの上限に達しました):", JSON.stringify(message.body));
  }
  batch.ackAll();
}
