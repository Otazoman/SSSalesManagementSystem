import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import * as logSchema from "../../db/audit-schema";
import type { Env } from "../../types/env";
import { redactAuditValues } from "./audit-redact";
import { writeAuditLog, writeAuditLogs } from "./audit-logger";
import { writeSystemAuditLog } from "./write-system-audit-log";

// 監査ログの書き込み(writer)で秘密情報が伏せられることを確認する(多層防御)
describe("redactAuditValues", () => {
  it("秘密情報のキーの値を [REDACTED] に置き換える(camelCase / snake_case の両方)", () => {
    const input = {
      password: "p1",
      passwordHash: "h1",
      password_hash: "h2",
      smtp_pass: "s1",
      smtpPass: "s2",
      slack_bot_token: "t1",
      token: "t2",
      accessToken: "t3",
      refreshToken: "t4",
      resetToken: "t5",
      secret: "x1",
      clientSecret: "x2",
      apiKey: "k1",
      api_key: "k2",
      sessionId: "sess1",
      session_id: "sess2",
      codeHash: "c1",
      code_hash: "c2",
      otpCode: "123456",
      otp_code: "654321",
      credential: "cr1",
      credentials: "cr2",
      salt: "salt1",
      cookie: "ck1",
    };
    const result = redactAuditValues(input) as Record<string, unknown>;
    for (const key of Object.keys(input)) {
      expect(result[key], key).toBe("[REDACTED]");
    }
  });

  it("キーの大文字小文字は区別しない", () => {
    expect(redactAuditValues({ PASSWORD: "a", Api_Key: "b", SESSION_ID: "c" })).toEqual({
      PASSWORD: "[REDACTED]",
      Api_Key: "[REDACTED]",
      SESSION_ID: "[REDACTED]",
    });
  });

  it("入れ子のオブジェクトと配列の中も再帰的に伏せる", () => {
    const input = {
      name: "設定",
      smtp: { host: "smtp.example.test", auth: { user: "u", pass: "x", token: "t" } },
      items: [{ id: "1", secret: "s1" }, { id: "2", nested: [{ otp_code: "111111" }] }],
    };
    expect(redactAuditValues(input)).toEqual({
      name: "設定",
      smtp: { host: "smtp.example.test", auth: { user: "u", pass: "x", token: "[REDACTED]" } },
      items: [{ id: "1", secret: "[REDACTED]" }, { id: "2", nested: [{ otp_code: "[REDACTED]" }] }],
    });
  });

  it("一致しないキー(key / id / email / ip / 口座情報など)は変更しない", () => {
    const input = {
      key: "a",
      id: "EMP001",
      email: "user@example.test",
      ip: "192.0.2.1",
      bankAccountNumber: "1234567",
      bank_name: "テスト銀行",
      tokenCount: 3,
      passwordPolicy: "strong",
      accountHolderKana: "テスト",
    };
    expect(redactAuditValues(input)).toEqual(input);
  });

  it("既に [REDACTED で始まる伏せ字はそのまま残す", () => {
    expect(
      redactAuditValues({ passwordHash: "[REDACTED_OLD]", token: "[REDACTED_AND_RESET]", secret: "[REDACTED]" }),
    ).toEqual({ passwordHash: "[REDACTED_OLD]", token: "[REDACTED_AND_RESET]", secret: "[REDACTED]" });
  });

  it("入力を書き換えない(新しいオブジェクトを返す)", () => {
    const input = { user: { password: "p", list: [{ token: "t" }] }, id: "1" };
    const snapshot = JSON.parse(JSON.stringify(input));
    const result = redactAuditValues(input);
    expect(input).toEqual(snapshot);
    expect(result).not.toBe(input);
    expect((result as typeof input).user.password).toBe("[REDACTED]");
  });

  it("オブジェクト・配列以外の値(文字列・数値・null・Date)はそのまま返す", () => {
    const date = new Date("2026-12-04T00:00:00Z");
    expect(redactAuditValues("plain")).toBe("plain");
    expect(redactAuditValues(12)).toBe(12);
    expect(redactAuditValues(null)).toBe(null);
    expect(redactAuditValues(date)).toBe(date);
  });
});

const logDb = drizzle(env.DB_LOG, { schema: logSchema });

beforeEach(async () => {
  await logDb.delete(logSchema.auditLogs);
});

describe("監査ログの書き込みで秘密情報を伏せる(DB)", () => {
  it("writeAuditLog は oldValues / newValues を伏せた JSON を保存する", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.post("/api/x", async (c) => {
      await writeAuditLog(
        c,
        "UPDATE_THING",
        "things",
        "T-1",
        { smtp_pass: "old-pass", name: "旧" },
        { smtpPass: "new-pass", name: "新", nested: { refreshToken: "rt" } },
        true,
      );
      return c.json({ ok: true });
    });
    await app.request("/api/x", { method: "POST" }, env);

    const [row] = await logDb.select().from(logSchema.auditLogs);
    expect(JSON.parse(row.oldValues as string)).toEqual({ smtp_pass: "[REDACTED]", name: "旧" });
    expect(JSON.parse(row.newValues as string)).toEqual({
      smtpPass: "[REDACTED]",
      name: "新",
      nested: { refreshToken: "[REDACTED]" },
    });
    expect(row.newValues).not.toContain("new-pass");
    expect(row.oldValues).not.toContain("old-pass");
  });

  it("writeAuditLogs(まとめて書く)も伏せた JSON を保存する", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.post("/api/y", async (c) => {
      await writeAuditLogs(
        c,
        [
          { action: "IMPORT_A", tableName: "things", recordId: "A-1", newValues: { apiKey: "key-1", id: "A-1" } },
          { action: "IMPORT_A", tableName: "things", recordId: "A-2", oldValues: { cookie: "ck" } },
        ],
        true,
      );
      return c.json({ ok: true });
    });
    await app.request("/api/y", { method: "POST" }, env);

    const rows = await logDb.select().from(logSchema.auditLogs);
    expect(rows).toHaveLength(2);
    const newValues = rows.find((r) => r.recordId === "A-1")?.newValues as string;
    expect(JSON.parse(newValues)).toEqual({ apiKey: "[REDACTED]", id: "A-1" });
    const oldValues = rows.find((r) => r.recordId === "A-2")?.oldValues as string;
    expect(JSON.parse(oldValues)).toEqual({ cookie: "[REDACTED]" });
  });

  it("writeSystemAuditLog も伏せた JSON を保存する", async () => {
    await writeSystemAuditLog(env, {
      action: "CRON_SETTING",
      tableName: "system_settings",
      recordId: "GLOBAL",
      newValues: { slack_bot_token: "xoxb-secret", channel: "general" },
    });

    const [row] = await logDb.select().from(logSchema.auditLogs);
    expect(JSON.parse(row.newValues as string)).toEqual({ slack_bot_token: "[REDACTED]", channel: "general" });
    expect(row.newValues).not.toContain("xoxb-secret");
  });
});
