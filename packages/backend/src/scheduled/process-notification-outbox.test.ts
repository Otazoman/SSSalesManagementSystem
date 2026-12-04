import { describe, it, expect, beforeEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as auditSchema from "../db/audit-schema";

// 実際の SMTP には接続できないため、送信の境界(sendEmail)だけを差し替える
vi.mock("../platform/mail/mailer", () => ({
  sendEmail: vi.fn(async () => {}),
}));

import { sendEmail } from "../platform/mail/mailer";
import { processNotificationById, processNotificationOutbox } from "./process-notification-outbox";
import { enqueueNotification } from "../platform/notifications/enqueue-notification";

const mockedSendEmail = vi.mocked(sendEmail);
const dbLog = drizzle(env.DB_LOG, { schema: auditSchema });

async function enqueue(subject = "確認コード") {
  return enqueueNotification({
    dbLog: env.DB_LOG,
    category: "quote_download_otp",
    documentId: "QT-1",
    recipientTo: "to@example.com",
    subject,
    body: "1234",
  });
}

async function rowOf(id: string) {
  const rows = await dbLog
    .select()
    .from(auditSchema.mailDeliveryLogs)
    .where(eq(auditSchema.mailDeliveryLogs.id, id));
  return rows[0];
}

beforeEach(async () => {
  await dbLog.delete(auditSchema.mailDeliveryLogs);
  mockedSendEmail.mockReset();
  mockedSendEmail.mockImplementation(async () => {});
});

// PERF-08: OTP メールは登録の直後に1件だけ送る。再送は今の定期処理に任せる
describe("processNotificationById(PERF-08)", () => {
  it("enqueueNotification は登録した行の id を返し、その行を定期処理を待たずに送る", async () => {
    const id = await enqueue();
    expect(typeof id).toBe("string");

    await processNotificationById(env, id);

    expect(mockedSendEmail).toHaveBeenCalledTimes(1);
    expect((await rowOf(id)).status).toBe("SUCCESS");
  });

  it("同じ行は2回送らない(すぐに送る処理と定期処理が重なっても1回)", async () => {
    const id = await enqueue();

    await Promise.all([processNotificationById(env, id), processNotificationOutbox(env)]);
    await processNotificationById(env, id);
    await processNotificationOutbox(env);

    expect(mockedSendEmail).toHaveBeenCalledTimes(1);
    expect((await rowOf(id)).status).toBe("SUCCESS");
  });

  it("送信に失敗した行は PENDING に戻り、再送の時刻になれば定期処理で送られる", async () => {
    mockedSendEmail.mockRejectedValueOnce(new Error("SMTP の接続に失敗"));
    const id = await enqueue();

    await processNotificationById(env, id);
    const failed = await rowOf(id);
    expect(failed).toMatchObject({ status: "PENDING", retryCount: 1, errorMessage: "SMTP の接続に失敗" });
    expect(failed.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());

    // 再送の時刻前の定期処理では送らない
    await processNotificationOutbox(env);
    expect(mockedSendEmail).toHaveBeenCalledTimes(1);

    // 再送の時刻を過ぎた後の定期処理で送る
    await dbLog
      .update(auditSchema.mailDeliveryLogs)
      .set({ nextAttemptAt: new Date(Date.now() - 1000) })
      .where(eq(auditSchema.mailDeliveryLogs.id, id));
    await processNotificationOutbox(env);
    expect(mockedSendEmail).toHaveBeenCalledTimes(2);
    expect((await rowOf(id)).status).toBe("SUCCESS");
  });
});

describe("定期処理: 送信の途中で止まった行の救済(PERF-08)", () => {
  async function markProcessing(id: string, minutesAgo: number) {
    await dbLog
      .update(auditSchema.mailDeliveryLogs)
      .set({ status: "PROCESSING", nextAttemptAt: new Date(Date.now() - minutesAgo * 60_000) })
      .where(eq(auditSchema.mailDeliveryLogs.id, id));
  }

  it("PROCESSING のまま5分以上たった行は PENDING に戻して送る(再試行の回数に数える)", async () => {
    const id = await enqueue();
    await markProcessing(id, 6);

    await processNotificationOutbox(env);

    expect(mockedSendEmail).toHaveBeenCalledTimes(1);
    expect(await rowOf(id)).toMatchObject({ status: "SUCCESS", retryCount: 1 });
  });

  it("PROCESSING になって5分たっていない行(送信中)は触らない", async () => {
    const id = await enqueue();
    await markProcessing(id, 1);

    await processNotificationOutbox(env);

    expect(mockedSendEmail).not.toHaveBeenCalled();
    expect((await rowOf(id)).status).toBe("PROCESSING");
  });

  it("再試行の回数が上限に達した行は、戻さずに FAILED にする", async () => {
    const id = await enqueue();
    await dbLog
      .update(auditSchema.mailDeliveryLogs)
      .set({ retryCount: 2 })
      .where(eq(auditSchema.mailDeliveryLogs.id, id));
    await markProcessing(id, 6);

    await processNotificationOutbox(env);

    expect(mockedSendEmail).not.toHaveBeenCalled();
    expect(await rowOf(id)).toMatchObject({ status: "FAILED", retryCount: 3 });
  });
});

// 最終状態の行の本文から、パスワード再設定の token と帳票の確認コードを消す(登録された本文は送信時に全文を使う)
describe("最終状態の行の本文の秘密の値を消す", () => {
  const RESET_TOKEN = "3f2c9a4e-1b7d-4c8e-9f00-aabbccddeeff";
  const resetBody = `パスワード再設定URL:\nhttps://example.test/password-reset?token=${RESET_TOKEN}\n※破棄してください。`;
  const otpBody = "見積書ダウンロードの確認コードは以下の通りです。\n\n4821\n\nこのコードは発行から10分間有効です。";

  async function enqueueWith(category: string, body: string, subject = "件名") {
    return enqueueNotification({
      dbLog: env.DB_LOG,
      category,
      documentId: "DOC-1",
      recipientTo: "to@example.com",
      subject,
      body,
    });
  }

  it("SUCCESS になった再設定メールは token を消し、送った本文には token が残る", async () => {
    const id = await enqueueWith("password_reset", resetBody);

    await processNotificationById(env, id);

    expect(mockedSendEmail.mock.calls[0][0].text).toContain(RESET_TOKEN);
    expect(await rowOf(id)).toMatchObject({
      status: "SUCCESS",
      category: "password_reset",
      recipientTo: "to@example.com",
      subject: "件名",
      body: resetBody.replace(`token=${RESET_TOKEN}`, "token=(保存しません)"),
    });
  });

  it("SUCCESS になった確認コードのメールはコードを消し、送った本文にはコードが残る", async () => {
    const id = await enqueueWith("quote_download_otp", otpBody);

    await processNotificationById(env, id);

    expect(mockedSendEmail.mock.calls[0][0].text).toContain("4821");
    const row = await rowOf(id);
    expect(row.status).toBe("SUCCESS");
    expect(row.body).toBe(
      "見積書ダウンロードの確認コードは以下の通りです。\n\n(確認コードは保存しません)\n\nこのコードは発行から10分間有効です。",
    );
  });

  it("再送の回数を使い切って FAILED になった行は、本文を消す", async () => {
    mockedSendEmail.mockRejectedValueOnce(new Error("SMTP の接続に失敗"));
    const id = await enqueueWith("password_reset", resetBody);
    await dbLog
      .update(auditSchema.mailDeliveryLogs)
      .set({ retryCount: 2 })
      .where(eq(auditSchema.mailDeliveryLogs.id, id));

    await processNotificationById(env, id);

    const row = await rowOf(id);
    expect(row).toMatchObject({ status: "FAILED", retryCount: 3 });
    expect(row.body).not.toContain(RESET_TOKEN);
    expect(row.body).toContain("password-reset?token=(保存しません)");
  });

  it("再送できる失敗では、本文を消さずに PENDING に戻す", async () => {
    mockedSendEmail.mockRejectedValueOnce(new Error("SMTP の接続に失敗"));
    const id = await enqueueWith("quote_download_otp", otpBody);

    await processNotificationById(env, id);

    expect(await rowOf(id)).toMatchObject({ status: "PENDING", retryCount: 1, body: otpBody });
  });

  it("送信の途中で止まり、再試行の上限で FAILED になった行も、本文を消す", async () => {
    const id = await enqueueWith("quote_download_otp", otpBody);
    await dbLog
      .update(auditSchema.mailDeliveryLogs)
      .set({ status: "PROCESSING", retryCount: 2, nextAttemptAt: new Date(Date.now() - 6 * 60_000) })
      .where(eq(auditSchema.mailDeliveryLogs.id, id));

    await processNotificationOutbox(env);

    const row = await rowOf(id);
    expect(row).toMatchObject({ status: "FAILED", retryCount: 3 });
    expect(row.body).not.toContain("4821");
  });

  it("対象外の category の本文は、最終状態になっても変えない", async () => {
    const body = `password-reset?token=${RESET_TOKEN}\n1234`;
    const id = await enqueueWith("sales_quote", body);

    await processNotificationById(env, id);

    expect(await rowOf(id)).toMatchObject({ status: "SUCCESS", body });
  });
});
