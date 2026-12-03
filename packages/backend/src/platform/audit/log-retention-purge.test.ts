// 日次の保存期間による削除の入口を確かめる。1つの削除が失敗しても、他の削除は続けて動くこと
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { env } from "cloudflare:test";

vi.mock("./audit-log-purge", () => ({ purgeExpiredAuditLogs: vi.fn(async () => ({})) }));
vi.mock("./mail-log-purge", () => ({ purgeExpiredMailLogs: vi.fn(async () => ({})) }));
vi.mock("./otp-log-purge", () => ({ purgeExpiredOtpChallenges: vi.fn(async () => ({})) }));

import { purgeExpiredAuditLogs } from "./audit-log-purge";
import { purgeExpiredMailLogs } from "./mail-log-purge";
import { purgeExpiredOtpChallenges } from "./otp-log-purge";
import { runScheduledLogRetentionPurge } from "./log-retention-purge";

const NOW = new Date("2026-12-02T18:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runScheduledLogRetentionPurge", () => {
  it("監査ログ・メール・OTP(2表)の4つを、それぞれ1回ずつ実行する", async () => {
    await runScheduledLogRetentionPurge(env, NOW);

    expect(purgeExpiredAuditLogs).toHaveBeenCalledTimes(1);
    expect(purgeExpiredMailLogs).toHaveBeenCalledTimes(1);
    expect(purgeExpiredOtpChallenges).toHaveBeenCalledTimes(2);
    expect(purgeExpiredOtpChallenges).toHaveBeenCalledWith(env, NOW, "otp_challenges");
    expect(purgeExpiredOtpChallenges).toHaveBeenCalledWith(env, NOW, "login_otp_challenges");
  });

  it("メールの削除が失敗しても、OTP と監査ログの削除は続けて実行し、例外は外へ出さない", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(purgeExpiredMailLogs).mockRejectedValueOnce(new Error("D1 error"));

    await expect(runScheduledLogRetentionPurge(env, NOW)).resolves.toBeUndefined();

    expect(purgeExpiredOtpChallenges).toHaveBeenCalledTimes(2);
    expect(purgeExpiredAuditLogs).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("監査ログの削除が失敗しても、後続の削除は動く", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(purgeExpiredAuditLogs).mockRejectedValueOnce(new Error("D1 error"));

    await runScheduledLogRetentionPurge(env, NOW);

    expect(purgeExpiredMailLogs).toHaveBeenCalledTimes(1);
    expect(purgeExpiredOtpChallenges).toHaveBeenCalledTimes(2);
  });
});
