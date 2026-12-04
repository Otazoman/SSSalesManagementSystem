import { drizzle } from "drizzle-orm/d1";
import { and, inArray, lt } from "drizzle-orm";
import * as otpSchema from "../../db/otp-schema";
import type { Env } from "../../types/env";
import { runLogRetentionPurge, type LogPurgeOptions, type LogPurgeResult } from "./log-retention";

/**
 * OTP の記録(DB_OTP)の保存期間による削除。保存期間は会社設定の otp_log_retention_days(日)。
 * 対象は作成日時(created_at)が期間より古く、かつ有効期限(expires_at)を過ぎた行だけ。
 * 有効期限内のチャレンジは、作成日時が古くても消さない。
 * 表は2つ(帳票ダウンロード用 otp_challenges・ログイン用 login_otp_challenges)あり、表ごとに別々に実行・記録する。
 */
export const OTP_LOG_PURGE_ACTION = "OTP_LOG_PURGE";
export type OtpPurgeTable = "otp_challenges" | "login_otp_challenges";

export async function purgeExpiredOtpChallenges(
  env: Pick<Env, "DB_OTP" | "DB_LOG" | "COMPANY_SETTINGS" | "AUDIT_LOG_RETRY_QUEUE">,
  now: Date,
  target: OtpPurgeTable,
  options: LogPurgeOptions = {},
): Promise<LogPurgeResult> {
  const dbOtp = drizzle(env.DB_OTP, { schema: otpSchema });
  const table = target === "otp_challenges" ? otpSchema.otpChallenges : otpSchema.loginOtpChallenges;
  return runLogRetentionPurge(
    env,
    {
      now,
      settingKey: "otp_log_retention_days",
      action: OTP_LOG_PURGE_ACTION,
      table: target,
      deleteChunk: async ({ cutoff, now: current, chunkSize }) => {
        const oldIds = dbOtp
          .select({ id: table.id })
          .from(table)
          .where(and(lt(table.createdAt, cutoff), lt(table.expiresAt, current)))
          .limit(chunkSize);
        const result = await dbOtp.delete(table).where(inArray(table.id, oldIds)).run();
        return result.meta.changes ?? 0;
      },
    },
    options,
  );
}
