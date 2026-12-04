import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as logSchema from "../../../db/audit-schema";
import { auditLogsRouter } from "./index";
import { auditLogResourceOptionsResponseSchema, auditLogSearchResponseSchema } from "shared/admin/audit-logs";

// TSK-019 段階D(テスト時の検査): 操作ログの応答が、shared の定義(valibot)に合うことを確かめる
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
const logDb = drizzle(env.DB_LOG, { schema: logSchema });

beforeEach(async () => {
  await logDb.delete(logSchema.auditLogs);
  await logDb.insert(logSchema.auditLogs).values({
    id: "A-1",
    userId: "EMP001",
    action: "CREATE_TEST",
    tableName: "sales_quotes",
    recordId: "QT-1",
    oldValues: null,
    newValues: JSON.stringify({ id: "QT-1" }),
    performedAt: new Date(),
    ipAddress: "203.0.113.1",
    userAgent: "test-agent",
    requestMethod: "POST",
    requestPath: "/api/sales/quotes",
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await auditLogsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

describe("操作ログの応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET /resources の応答は auditLogResourceOptionsResponseSchema に合う", async () => {
    const res = await call("/resources");
    expect(res.status).toBe(200);
    expect(v.safeParse(auditLogResourceOptionsResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /search(未指定時は配列、指定時は {data, pagination})の応答が合う", async () => {
    const list = await call("/search", json({}));
    expect(list.status).toBe(200);
    const listBody = await list.json();
    expect(Array.isArray(listBody)).toBe(true);
    expect(v.safeParse(auditLogSearchResponseSchema, listBody).success).toBe(true);

    const paged = await call("/search", json({ page: 1, limit: 10 }));
    expect(paged.status).toBe(200);
    expect(v.safeParse(auditLogSearchResponseSchema, await paged.json()).success).toBe(true);
  });
});
