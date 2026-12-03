import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as logSchema from "../../db/audit-schema";
import * as otpSchema from "../../db/otp-schema";
import { purgeExpiredOtpChallenges, OTP_LOG_PURGE_ACTION } from "./otp-log-purge";

// 固定した「今」
const NOW = new Date("2026-12-02T18:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const dbOtp = drizzle(env.DB_OTP, { schema: otpSchema });
const dbLog = drizzle(env.DB_LOG, { schema: logSchema });

// 作成日時 createdAt、有効期限 expiresAt を指定して、帳票用のチャレンジを作る
function docChallenge(id: string, createdAt: Date, expiresAt: Date) {
  return {
    id,
    documentType: "sales_quote",
    documentId: "QT-0001",
    attachmentId: "att-1",
    email: "a@example.com",
    otpCode: "hash",
    expiresAt,
    attemptCount: 0,
    createdAt,
  };
}

function loginChallenge(id: string, createdAt: Date, expiresAt: Date) {
  return {
    id,
    userId: "E001",
    codeHash: "hash",
    channel: "email",
    expiresAt,
    attemptCount: 0,
    lastSentAt: createdAt,
    createdAt,
  };
}

async function setRetention(value: unknown) {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({ otp_log_retention_days: value }));
}

async function docIds() {
  return (await dbOtp.select().from(otpSchema.otpChallenges)).map((r) => r.id).sort();
}

async function loginIds() {
  return (await dbOtp.select().from(otpSchema.loginOtpChallenges)).map((r) => r.id).sort();
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.delete("config");
  await dbOtp.delete(otpSchema.otpChallenges);
  await dbOtp.delete(otpSchema.loginOtpChallenges);
  await dbLog.delete(logSchema.auditLogs);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("OTP の記録の保存期間による削除", () => {
  it("保存期間が未設定(null)の時は何も削除しない", async () => {
    const old = new Date(NOW.getTime() - 400 * DAY_MS);
    await dbOtp.insert(otpSchema.otpChallenges).values(docChallenge("doc-old", old, old));
    await setRetention(null);

    const result = await purgeExpiredOtpChallenges(env, NOW, "otp_challenges");

    expect(result).toEqual({ status: "skipped", retentionDays: null, deletedCount: 0, before: null });
    expect(await docIds()).toEqual(["doc-old"]);
  });

  it("作成日時が期間より古く、かつ有効期限が過ぎた行だけを消す(有効なチャレンジは古くても残す)", async () => {
    await setRetention(30);
    const old = new Date(NOW.getTime() - 60 * DAY_MS);
    const pastExpiry = new Date(NOW.getTime() - 59 * DAY_MS);
    const stillValid = new Date(NOW.getTime() + 5 * 60 * 1000);
    await dbOtp.insert(otpSchema.otpChallenges).values([
      docChallenge("doc-expired-old", old, pastExpiry),
      docChallenge("doc-valid-old", old, stillValid), // 作成は古いが、まだ有効 → 残す
      docChallenge("doc-recent", new Date(NOW.getTime() - 1 * DAY_MS), pastExpiry), // 期限切れでも期間内 → 残す
    ]);

    const result = await purgeExpiredOtpChallenges(env, NOW, "otp_challenges");

    expect(result.status).toBe("completed");
    expect(result.deletedCount).toBe(1);
    expect(await docIds()).toEqual(["doc-recent", "doc-valid-old"]);
  });

  it("ログイン用の表(login_otp_challenges)も同じ条件で消し、表ごとに監査ログを1行書く", async () => {
    await setRetention(30);
    const old = new Date(NOW.getTime() - 60 * DAY_MS);
    const pastExpiry = new Date(NOW.getTime() - 59 * DAY_MS);
    const stillValid = new Date(NOW.getTime() + 60 * 1000);
    await dbOtp.insert(otpSchema.loginOtpChallenges).values([
      loginChallenge("login-expired-old", old, pastExpiry),
      loginChallenge("login-valid-old", old, stillValid),
    ]);

    const result = await purgeExpiredOtpChallenges(env, NOW, "login_otp_challenges");

    expect(result.deletedCount).toBe(1);
    expect(await loginIds()).toEqual(["login-valid-old"]);
    const audit = await dbLog.select().from(logSchema.auditLogs);
    expect(audit).toHaveLength(1);
    expect(audit[0].action).toBe(OTP_LOG_PURGE_ACTION);
    expect(audit[0].tableName).toBe("login_otp_challenges");
    expect(JSON.parse(audit[0].newValues as string)).toEqual({
      retentionDays: 30,
      deletedCount: 1,
      before: result.before,
      table: "login_otp_challenges",
    });
  });

  it("対象が0件の時は監査ログを書かない。もう一方の表には影響しない", async () => {
    await setRetention(30);
    const old = new Date(NOW.getTime() - 60 * DAY_MS);
    await dbOtp.insert(otpSchema.loginOtpChallenges).values(loginChallenge("login-old", old, old));

    const result = await purgeExpiredOtpChallenges(env, NOW, "otp_challenges");

    expect(result.deletedCount).toBe(0);
    expect(await dbLog.select().from(logSchema.auditLogs)).toHaveLength(0);
    expect(await loginIds()).toEqual(["login-old"]);
  });
});
