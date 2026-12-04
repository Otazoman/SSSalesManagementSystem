import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as logSchema from "../../db/audit-schema";
import { purgeExpiredAuditLogs, AUDIT_LOG_PURGE_ACTION } from "./audit-log-purge";
import { parseRetentionDays } from "./log-retention";

// 固定した「今」(JST 2026-12-03 03:00 相当の UTC 時刻)
const NOW = new Date("2026-12-02T18:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const dbLog = drizzle(env.DB_LOG, { schema: logSchema });

function row(id: string, performedAt: Date) {
  return {
    id,
    userId: "E001",
    action: "TEST",
    tableName: "items",
    recordId: id,
    oldValues: null,
    newValues: null,
    performedAt,
  };
}

async function setRetention(value: unknown) {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({ audit_log_retention_days: value }));
}

async function allRows() {
  return dbLog.select().from(logSchema.auditLogs);
}

// 削除の対象になった行(AUDIT_LOG_PURGE の行は除く)
async function userRows() {
  return (await allRows()).filter((r) => r.action !== AUDIT_LOG_PURGE_ACTION);
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.delete("config");
  await dbLog.delete(logSchema.auditLogs);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseRetentionDays", () => {
  it("1〜3650 の整数は日数として返す(文字列も可)", () => {
    expect(parseRetentionDays(1)).toBe(1);
    expect(parseRetentionDays(3650)).toBe(3650);
    expect(parseRetentionDays("365")).toBe(365);
  });

  it("未設定・null・空文字は null(無期限)", () => {
    expect(parseRetentionDays(undefined)).toBeNull();
    expect(parseRetentionDays(null)).toBeNull();
    expect(parseRetentionDays("")).toBeNull();
  });

  it("範囲外・整数でない値は null(削除しない)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseRetentionDays(0)).toBeNull();
    expect(parseRetentionDays(3651)).toBeNull();
    expect(parseRetentionDays(1.5)).toBeNull();
    expect(parseRetentionDays("abc")).toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});

describe("purgeExpiredAuditLogs", () => {
  it("保存期間が未設定(null)の時は何も削除せず、監査ログも書かない", async () => {
    await dbLog.insert(logSchema.auditLogs).values(row("old-1", new Date(NOW.getTime() - 4000 * DAY_MS)));
    await setRetention(null);

    const result = await purgeExpiredAuditLogs(env, NOW);

    expect(result).toEqual({ status: "skipped", retentionDays: null, deletedCount: 0, before: null });
    expect((await allRows()).map((r) => r.id)).toEqual(["old-1"]);
  });

  it("キーが無い(未設定)時も何も削除しない", async () => {
    await dbLog.insert(logSchema.auditLogs).values(row("old-1", new Date(NOW.getTime() - 4000 * DAY_MS)));

    const result = await purgeExpiredAuditLogs(env, NOW);

    expect(result.status).toBe("skipped");
    expect(await allRows()).toHaveLength(1);
  });

  it("保存期間より古い行だけを削除し、期間内の行は残す(境界の前後も確かめる)", async () => {
    await setRetention(30);
    const cutoff = NOW.getTime() - 30 * DAY_MS;
    await dbLog.insert(logSchema.auditLogs).values([
      row("older-1", new Date(cutoff - DAY_MS)),
      row("older-2", new Date(cutoff - 1000)),
      row("boundary-same", new Date(cutoff)), // 基準日時ちょうどは残す(performed_at < 基準日時 のみ削除)
      row("newer", new Date(NOW.getTime() - 1 * DAY_MS)),
    ]);

    const result = await purgeExpiredAuditLogs(env, NOW);

    expect(result.status).toBe("completed");
    expect(result.deletedCount).toBe(2);
    expect(result.retentionDays).toBe(30);
    expect(result.before).toBe(new Date(cutoff).toISOString());
    const remaining = await allRows();
    const userRows = remaining.filter((r) => r.action !== AUDIT_LOG_PURGE_ACTION).map((r) => r.id).sort();
    expect(userRows).toEqual(["boundary-same", "newer"]);
  });

  it("削除の件数が上限(チャンク)を超えても、上限まで分けて削除し、残りがあれば partial を返す", async () => {
    await setRetention(1);
    await dbLog.insert(logSchema.auditLogs).values(
      Array.from({ length: 5 }, (_, i) => row(`old-${i}`, new Date(NOW.getTime() - 10 * DAY_MS + i))),
    );

    const first = await purgeExpiredAuditLogs(env, NOW, { chunkSize: 2, maxChunks: 1 });
    expect(first.status).toBe("partial");
    expect(first.deletedCount).toBe(2);
    expect(await userRows()).toHaveLength(3);

    const second = await purgeExpiredAuditLogs(env, NOW, { chunkSize: 2, maxChunks: 10 });
    expect(second.status).toBe("completed");
    expect(second.deletedCount).toBe(3);
    expect(await userRows()).toHaveLength(0);
  });

  it("1回で削除した後、AUDIT_LOG_PURGE の監査ログを1行だけ書く(実行者 SYSTEM・削除件数・基準日時を記録)", async () => {
    await setRetention(7);
    await dbLog.insert(logSchema.auditLogs).values([
      row("old-a", new Date(NOW.getTime() - 20 * DAY_MS)),
      row("old-b", new Date(NOW.getTime() - 21 * DAY_MS)),
    ]);

    const result = await purgeExpiredAuditLogs(env, NOW);

    const rows = await allRows();
    expect(rows).toHaveLength(1);
    const purge = rows[0];
    expect(purge.action).toBe("AUDIT_LOG_PURGE");
    expect(purge.tableName).toBe("audit_logs");
    expect(purge.userId).toBe("SYSTEM");
    expect(purge.ipAddress).toBeNull();
    expect(purge.requestPath).toBeNull();
    expect(JSON.parse(purge.newValues as string)).toEqual({
      retentionDays: 7,
      deletedCount: 2,
      before: result.before,
      table: "audit_logs",
    });
  });

  it("削除が0件の時は、AUDIT_LOG_PURGE の行を書かない", async () => {
    await setRetention(30);
    await dbLog.insert(logSchema.auditLogs).values(row("newer", new Date(NOW.getTime() - DAY_MS)));

    const result = await purgeExpiredAuditLogs(env, NOW);

    expect(result.deletedCount).toBe(0);
    expect(result.status).toBe("completed");
    expect((await allRows()).map((r) => r.id)).toEqual(["newer"]);
  });

  it("保存期間の設定が不正な時は、削除しない", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await dbLog.insert(logSchema.auditLogs).values(row("old-1", new Date(NOW.getTime() - 4000 * DAY_MS)));
    await setRetention(0);

    const result = await purgeExpiredAuditLogs(env, NOW);

    expect(result.status).toBe("skipped");
    expect(await allRows()).toHaveLength(1);
  });
});
