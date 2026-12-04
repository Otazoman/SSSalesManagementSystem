import { describe, it, expect, beforeEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import type { AppContext } from "../platform/http/app-context";
import * as logSchema from "../db/audit-schema";
import type { Env } from "../types/env";
import { writeAuditLog, writeAuditLogs } from "../platform/audit/audit-logger";
import {
  handleAuditLogRetryBatch,
  handleAuditLogDeadLetterBatch,
  isAuditLogDeadLetterQueue,
  type AuditLogRetryMessage,
} from "./audit-log-retry";

// TSK-017: 監査ログの書き込みに失敗した時だけ、やり直しのキュー(Cloudflare Queues)に入れる
const logDb = drizzle(env.DB_LOG, { schema: logSchema });

function fakeQueue() {
  const sent: AuditLogRetryMessage[] = [];
  return {
    sent,
    queue: {
      send: vi.fn(async (body: AuditLogRetryMessage) => void sent.push(body)),
      sendBatch: vi.fn(async (messages: Array<{ body: AuditLogRetryMessage }>) => void sent.push(...messages.map((m) => m.body))),
    },
  };
}

/** DB_LOG への書き込みが必ず失敗する env(読み取りも含めて失敗させる) */
function failingLogEnv(queue: unknown) {
  const failing = new Proxy(env.DB_LOG, {
    get(target, prop) {
      if (prop === "prepare" || prop === "batch" || prop === "exec") {
        return () => {
          throw new Error("DB_LOG に書き込めません");
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { ...(env as unknown as Env), DB_LOG: failing, AUDIT_LOG_RETRY_QUEUE: queue } as unknown as Env;
}

function fakeBatch(queue: string, bodies: AuditLogRetryMessage[]) {
  return {
    queue,
    messages: bodies.map((body, i) => ({ id: `m${i}`, timestamp: new Date(), attempts: 1, body, ack: vi.fn(), retry: vi.fn() })),
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  };
}

const message = (id: string): AuditLogRetryMessage => ({
  id,
  userId: "EMP001",
  action: "TEST_ACTION",
  tableName: "test",
  recordId: "R-1",
  oldValues: null,
  newValues: JSON.stringify({ a: 1 }),
  performedAt: "2026-11-28T00:00:00.000Z",
});

beforeEach(async () => {
  await logDb.delete(logSchema.auditLogs);
});

describe("TSK-017: 監査ログの書き込みに失敗した時", () => {
  it("writeAuditLog は、書けなかった監査ログをやり直しのキューに入れる(処理は止めない)", async () => {
    const { sent, queue } = fakeQueue();
    const c = { env: failingLogEnv(queue), req: { raw: new Request("http://localhost/"), header: () => undefined } } as unknown as AppContext;
    await expect(writeAuditLog(c, "TEST_ACTION", "test", "R-1", null, { a: 1 }, true)).resolves.toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ action: "TEST_ACTION", tableName: "test", recordId: "R-1", newValues: JSON.stringify({ a: 1 }) });
    expect(typeof sent[0].performedAt).toBe("string");
  });

  it("writeAuditLogs は、書けなかった全ての監査ログをキューに入れる", async () => {
    const { sent, queue } = fakeQueue();
    const c = { env: failingLogEnv(queue), req: { raw: new Request("http://localhost/"), header: () => undefined } } as unknown as AppContext;
    await writeAuditLogs(c, [1, 2, 3].map((i) => ({ action: "A", tableName: "t", recordId: `R-${i}` })), true);
    expect(sent.map((m) => m.recordId)).toEqual(["R-1", "R-2", "R-3"]);
  });

  it("キューが無い環境では、今までどおり処理を止めない", async () => {
    const c = { env: failingLogEnv(undefined), req: { raw: new Request("http://localhost/"), header: () => undefined } } as unknown as AppContext;
    await expect(writeAuditLog(c, "TEST_ACTION", "test", "R-1", null, null, true)).resolves.toBeUndefined();
  });

  it("書き込めた時は、キューに入れない", async () => {
    const { sent, queue } = fakeQueue();
    const c = { env: { ...(env as unknown as Env), AUDIT_LOG_RETRY_QUEUE: queue }, req: { raw: new Request("http://localhost/"), header: () => undefined } } as unknown as AppContext;
    await writeAuditLog(c, "TEST_ACTION", "test", "R-1", null, null, true);
    expect(sent).toHaveLength(0);
    expect(await logDb.select().from(logSchema.auditLogs)).toHaveLength(1);
  });
});

describe("TSK-017: やり直しのキューを受け取る処理", () => {
  it("TSK-019 段階C: リクエストの情報が無い古いメッセージも、そのまま書け、項目は null になる", async () => {
    const batch = fakeBatch("my-erp-audit-log-retry", [message("OLD-1")]);
    await handleAuditLogRetryBatch(batch as never, env as unknown as Env);
    expect(batch.ackAll).toHaveBeenCalled();
    const [row] = await logDb.select().from(logSchema.auditLogs).where(eq(logSchema.auditLogs.id, "OLD-1"));
    expect(row).toMatchObject({ ipAddress: null, userAgent: null, requestMethod: null, requestPath: null });
  });

  it("TSK-019 段階C: リクエストの情報を含むメッセージは、その値を書く", async () => {
    const withInfo: AuditLogRetryMessage = {
      ...message("NEW-1"),
      ipAddress: "203.0.113.7",
      userAgent: "TestBrowser/1.0",
      requestMethod: "DELETE",
      requestPath: "/api/things/T-1",
    };
    const batch = fakeBatch("my-erp-audit-log-retry", [withInfo]);
    await handleAuditLogRetryBatch(batch as never, env as unknown as Env);
    const [row] = await logDb.select().from(logSchema.auditLogs).where(eq(logSchema.auditLogs.id, "NEW-1"));
    expect(row).toMatchObject({ ipAddress: "203.0.113.7", userAgent: "TestBrowser/1.0", requestMethod: "DELETE", requestPath: "/api/things/T-1" });
  });

  it("監査ログを書き込み、全て受け取ったことにする。同じ ID が既にあれば二重に書かない", async () => {
    const batch = fakeBatch("my-erp-audit-log-retry", [message("L-1"), message("L-2")]);
    await handleAuditLogRetryBatch(batch as never, env as unknown as Env);
    expect(batch.ackAll).toHaveBeenCalled();
    expect((await logDb.select().from(logSchema.auditLogs)).map((r) => r.id).sort()).toEqual(["L-1", "L-2"]);

    const again = fakeBatch("my-erp-audit-log-retry", [message("L-1")]);
    await handleAuditLogRetryBatch(again as never, env as unknown as Env);
    expect(again.ackAll).toHaveBeenCalled();
    expect(await logDb.select().from(logSchema.auditLogs)).toHaveLength(2);
  });

  it("書き込めなければ、全てやり直す", async () => {
    const batch = fakeBatch("my-erp-audit-log-retry", [message("L-1")]);
    await handleAuditLogRetryBatch(batch as never, failingLogEnv(undefined));
    expect(batch.retryAll).toHaveBeenCalled();
    expect(batch.ackAll).not.toHaveBeenCalled();
  });

  it("dead letter queue は名前で見分け、内容をログに出して受け取ったことにする", async () => {
    expect(isAuditLogDeadLetterQueue("my-erp-audit-log-failed")).toBe(true);
    expect(isAuditLogDeadLetterQueue("my-erp-audit-log-failed-staging")).toBe(true);
    expect(isAuditLogDeadLetterQueue("my-erp-audit-log-retry")).toBe(false);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const batch = fakeBatch("my-erp-audit-log-failed", [message("L-9")]);
    await handleAuditLogDeadLetterBatch(batch as never);
    expect(batch.ackAll).toHaveBeenCalled();
    expect(errors.mock.calls.some((args) => String(args[1]).includes("L-9"))).toBe(true);
    errors.mockRestore();
  });
});
