// Worker の scheduled(Cron)の振り分けを確かめる。日次の監査ログ削除は、その Cron の時だけ動く
import { describe, it, expect, vi, beforeEach } from "vitest";
import { env } from "cloudflare:test";

vi.mock("./platform/audit/audit-log-purge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./platform/audit/audit-log-purge")>();
  return { ...actual, runScheduledAuditLogPurge: vi.fn(async () => {}) };
});
vi.mock("./scheduled/process-notification-outbox", () => ({
  processNotificationOutbox: vi.fn(async () => {}),
}));
vi.mock("./scheduled/process-report-template-compiles", () => ({
  processReportTemplateCompiles: vi.fn(async () => {}),
}));

import app from "./index";
import { AUDIT_LOG_PURGE_CRON, runScheduledAuditLogPurge } from "./platform/audit/audit-log-purge";
import { processNotificationOutbox } from "./scheduled/process-notification-outbox";
import { processReportTemplateCompiles } from "./scheduled/process-report-template-compiles";

type ScheduledHandler = (
  controller: { cron: string; scheduledTime: number },
  env: unknown,
  ctx: { waitUntil: (p: Promise<unknown>) => void },
) => Promise<void>;

function runScheduled(cron: string) {
  const waitUntil = vi.fn();
  const handler = (app as unknown as { scheduled: ScheduledHandler }).scheduled;
  return handler({ cron, scheduledTime: Date.now() }, env, { waitUntil }).then(() => waitUntil);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("scheduled の振り分け", () => {
  it("監査ログの削除の Cron(毎日 03:00 JST)では、削除だけを動かし、1分ごとの処理は動かさない", async () => {
    const waitUntil = await runScheduled(AUDIT_LOG_PURGE_CRON);

    expect(AUDIT_LOG_PURGE_CRON).toBe("0 18 * * *");
    expect(runScheduledAuditLogPurge).toHaveBeenCalledTimes(1);
    expect(processNotificationOutbox).not.toHaveBeenCalled();
    expect(processReportTemplateCompiles).not.toHaveBeenCalled();
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });

  it("1分ごとの Cron では、従来どおり通知の送信と帳票の変換を動かし、監査ログの削除は動かさない", async () => {
    const waitUntil = await runScheduled("* * * * *");

    expect(runScheduledAuditLogPurge).not.toHaveBeenCalled();
    expect(processNotificationOutbox).toHaveBeenCalledTimes(1);
    expect(processReportTemplateCompiles).toHaveBeenCalledTimes(1);
    expect(waitUntil).toHaveBeenCalledTimes(2);
  });
});
