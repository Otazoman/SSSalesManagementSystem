import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import * as logSchema from "../../db/audit-schema";
import type { Env } from "../../types/env";
import type { AppContext } from "../http/app-context";
import { writeAuditLog, writeAuditLogs } from "./audit-logger";
import { getAuditRequestInfo } from "./audit-request-info";

// TSK-019 段階C: 監査ログに、操作したリクエストの情報(IP・User-Agent・メソッド・パス)を残す
const logDb = drizzle(env.DB_LOG, { schema: logSchema });

beforeEach(async () => {
  await logDb.delete(logSchema.auditLogs);
});

/** 実際の Hono アプリ経由で呼び、本物のリクエスト(ヘッダ・クエリ付き)から監査ログを書かせる */
async function runRequest(path: string, headers: Record<string, string>, mode: "single" | "batch" = "single") {
  const app = new Hono<{ Bindings: Env }>();
  app.post("/api/things/:id", async (c) => {
    if (mode === "single") {
      await writeAuditLog(c, "CREATE_THING", "things", "T-1", null, { a: 1 }, true);
    } else {
      await writeAuditLogs(c, [{ action: "IMPORT_THING", tableName: "things", recordId: "T-1" }, { action: "IMPORT_THING", tableName: "things", recordId: "T-2" }], true);
    }
    return c.json({ ok: true });
  });
  const ctx = createExecutionContext();
  const res = await app.request(path, { method: "POST", headers }, env, ctx);
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(200);
}

describe("getAuditRequestInfo", () => {
  it("リクエストが無い(キュー・Cron など)時は全て null", () => {
    expect(getAuditRequestInfo(undefined)).toEqual({ ipAddress: null, userAgent: null, requestMethod: null, requestPath: null });
  });

  it("CF-Connecting-IP を X-Forwarded-For より優先し、User-Agent は 512 文字で切り詰める", () => {
    const headers: Record<string, string> = {
      "CF-Connecting-IP": "203.0.113.7",
      "X-Forwarded-For": "198.51.100.1",
      "User-Agent": "u".repeat(600),
    };
    const c = {
      req: {
        method: "PATCH",
        path: "/api/units/U-1",
        header: (name: string) => headers[name],
      },
    } as unknown as AppContext;
    const info = getAuditRequestInfo(c);
    expect(info.ipAddress).toBe("203.0.113.7");
    expect(info.userAgent).toHaveLength(512);
    expect(info.requestMethod).toBe("PATCH");
    expect(info.requestPath).toBe("/api/units/U-1");
  });

  it("CF-Connecting-IP が無ければ X-Forwarded-For を使い、ヘッダが無い項目は null", () => {
    const c = {
      req: { method: "GET", path: "/api/x", header: (name: string) => (name === "X-Forwarded-For" ? "198.51.100.1" : undefined) },
    } as unknown as AppContext;
    expect(getAuditRequestInfo(c)).toEqual({ ipAddress: "198.51.100.1", userAgent: null, requestMethod: "GET", requestPath: "/api/x" });
  });
});

describe("writeAuditLog / writeAuditLogs で書き込む時のリクエストの情報", () => {
  it("リクエストのヘッダ・メソッド・パスを記録し、クエリ文字列は含めない", async () => {
    await runRequest("/api/things/T-1?token=secret&id=9", {
      "CF-Connecting-IP": "203.0.113.7",
      "User-Agent": "TestBrowser/1.0",
    });
    const [row] = await logDb.select().from(logSchema.auditLogs);
    expect(row).toMatchObject({
      action: "CREATE_THING",
      ipAddress: "203.0.113.7",
      userAgent: "TestBrowser/1.0",
      requestMethod: "POST",
      requestPath: "/api/things/T-1",
    });
  });

  it("writeAuditLogs(batch)も、全行に同じリクエストの情報を入れる", async () => {
    await runRequest("/api/things/T-1", { "X-Forwarded-For": "198.51.100.2", "User-Agent": "BatchAgent" }, "batch");
    const rows = await logDb.select().from(logSchema.auditLogs);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({ ipAddress: "198.51.100.2", userAgent: "BatchAgent", requestMethod: "POST", requestPath: "/api/things/T-1" });
    }
  });

  it("ヘッダ・メソッド・パスが取れない c で書いた時は null で保存される", async () => {
    // getSession が req.raw を使うため、req 自体は残す(キュー・Cron などリクエストの情報が無い場合を想定)
    const c = { env, req: { raw: new Request("http://localhost/"), header: () => undefined } } as unknown as AppContext;
    await writeAuditLog(c, "SCHEDULED_TASK", "things", "T-9", null, null, true);
    const [row] = await logDb.select().from(logSchema.auditLogs);
    expect(row).toMatchObject({ action: "SCHEDULED_TASK", ipAddress: null, userAgent: null, requestMethod: null, requestPath: null });
  });
});
