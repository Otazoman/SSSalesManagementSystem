import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as logSchema from "../../db/audit-schema";
import { purgeExpiredMailLogs, MAIL_LOG_PURGE_ACTION } from "./mail-log-purge";
import { AUDIT_LOG_PURGE_ACTION } from "./audit-log-purge";

// 固定した「今」
const NOW = new Date("2026-12-02T18:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const dbLog = drizzle(env.DB_LOG, { schema: logSchema });

function mail(id: string, performedAt: Date, status: string) {
  return {
    id,
    type: "email",
    category: "sales_quote",
    documentId: "QT-0001",
    recipientTo: "a@example.com",
    subject: "見積",
    status,
    retryCount: 0,
    performedAt,
  };
}

async function setRetention(value: unknown) {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({ mail_log_retention_days: value }));
}

async function remainingIds() {
  const rows = await dbLog.select().from(logSchema.mailDeliveryLogs);
  return rows.map((r) => r.id).sort();
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.delete("config");
  await dbLog.delete(logSchema.mailDeliveryLogs);
  await dbLog.delete(logSchema.auditLogs);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("メール送信の記録の保存期間による削除", () => {
  it("保存期間が未設定(null)の時は何も削除しない", async () => {
    await dbLog.insert(logSchema.mailDeliveryLogs).values(mail("old", new Date(NOW.getTime() - 4000 * DAY_MS), "SUCCESS"));
    await setRetention(null);

    const result = await purgeExpiredMailLogs(env, NOW);

    expect(result).toEqual({ status: "skipped", retentionDays: null, deletedCount: 0, before: null });
    expect(await remainingIds()).toEqual(["old"]);
  });

  it("期間より古い SUCCESS・FAILED の行だけを消し、PENDING・PROCESSING は期間を過ぎていても残す", async () => {
    await setRetention(30);
    const old = new Date(NOW.getTime() - 60 * DAY_MS);
    await dbLog.insert(logSchema.mailDeliveryLogs).values([
      mail("old-success", old, "SUCCESS"),
      mail("old-failed", old, "FAILED"),
      mail("old-pending", old, "PENDING"),
      mail("old-processing", old, "PROCESSING"),
      mail("new-success", new Date(NOW.getTime() - 1 * DAY_MS), "SUCCESS"),
    ]);

    const result = await purgeExpiredMailLogs(env, NOW);

    expect(result.status).toBe("completed");
    expect(result.deletedCount).toBe(2);
    expect(result.retentionDays).toBe(30);
    expect(await remainingIds()).toEqual(["new-success", "old-pending", "old-processing"]);
  });

  it("削除が1件以上の時だけ MAIL_LOG_PURGE の監査ログを1行書く(表名・件数・基準日時を記録)", async () => {
    await setRetention(7);
    const old = new Date(NOW.getTime() - 20 * DAY_MS);
    await dbLog.insert(logSchema.mailDeliveryLogs).values([mail("a", old, "SUCCESS"), mail("b", old, "FAILED")]);

    const result = await purgeExpiredMailLogs(env, NOW);

    const audit = await dbLog.select().from(logSchema.auditLogs);
    expect(audit).toHaveLength(1);
    expect(audit[0].action).toBe(MAIL_LOG_PURGE_ACTION);
    expect(audit[0].action).not.toBe(AUDIT_LOG_PURGE_ACTION);
    expect(audit[0].tableName).toBe("mail_delivery_logs");
    expect(audit[0].userId).toBe("SYSTEM");
    expect(JSON.parse(audit[0].newValues as string)).toEqual({
      retentionDays: 7,
      deletedCount: 2,
      before: result.before,
      table: "mail_delivery_logs",
    });
  });

  it("削除が0件の時は、監査ログの行を書かない", async () => {
    await setRetention(30);
    await dbLog.insert(logSchema.mailDeliveryLogs).values(mail("pending", new Date(NOW.getTime() - 400 * DAY_MS), "PENDING"));

    const result = await purgeExpiredMailLogs(env, NOW);

    expect(result.deletedCount).toBe(0);
    expect(await dbLog.select().from(logSchema.auditLogs)).toHaveLength(0);
  });

  it("1回の上限(チャンク)を超えたら partial を返し、残りは次回に消える", async () => {
    await setRetention(1);
    const old = new Date(NOW.getTime() - 10 * DAY_MS);
    await dbLog.insert(logSchema.mailDeliveryLogs).values(
      Array.from({ length: 5 }, (_, i) => mail(`m-${i}`, new Date(old.getTime() + i), "SUCCESS")),
    );

    const first = await purgeExpiredMailLogs(env, NOW, { chunkSize: 2, maxChunks: 1 });
    expect(first.status).toBe("partial");
    expect(first.deletedCount).toBe(2);
    expect(await remainingIds()).toHaveLength(3);

    const second = await purgeExpiredMailLogs(env, NOW, { chunkSize: 2, maxChunks: 10 });
    expect(second.status).toBe("completed");
    expect(second.deletedCount).toBe(3);
    expect(await remainingIds()).toEqual([]);
  });
});
