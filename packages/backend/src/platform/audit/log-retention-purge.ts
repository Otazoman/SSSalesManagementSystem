import type { Env } from "../../types/env";
import { purgeExpiredAuditLogs } from "./audit-log-purge";
import { purgeExpiredMailLogs } from "./mail-log-purge";
import { purgeExpiredOtpChallenges } from "./otp-log-purge";

/**
 * Cron から呼ぶ入口(毎日の保存期間による削除)。監査ログ・メール送信の記録・OTP の記録(2表)を、
 * それぞれ独立に実行する。1つが失敗しても、他は続けて実行する(例外は握りつぶしてログに出す)。
 */
export async function runScheduledLogRetentionPurge(
  env: Env,
  now: Date = new Date(),
): Promise<void> {
  const jobs: Array<[string, () => Promise<unknown>]> = [
    ["監査ログ", () => purgeExpiredAuditLogs(env, now)],
    ["メール送信の記録", () => purgeExpiredMailLogs(env, now)],
    ["OTP の記録(帳票)", () => purgeExpiredOtpChallenges(env, now, "otp_challenges")],
    ["OTP の記録(ログイン)", () => purgeExpiredOtpChallenges(env, now, "login_otp_challenges")],
  ];
  for (const [label, job] of jobs) {
    try {
      await job();
    } catch (err) {
      console.error(`${label}の削除に失敗しました:`, err);
    }
  }
}
