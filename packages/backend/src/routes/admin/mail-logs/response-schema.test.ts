import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as logSchema from "../../../db/audit-schema";
import { mailLogsRouter } from "./index";
import { mailLogSearchResponseSchema } from "shared/admin/mail-logs";

// TSK-019 段階D(テスト時の検査): メール配信ログの検索の応答が、shared の定義(valibot)に合うことを確かめる
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
const logDb = drizzle(env.DB_LOG, { schema: logSchema });

beforeEach(async () => {
  await logDb.delete(logSchema.mailDeliveryLogs);
  await logDb.insert(logSchema.mailDeliveryLogs).values({
    id: "M-1",
    category: "sales_quote",
    documentId: "QT-1",
    smtpFrom: "system@example.com",
    recipientTo: "customer@example.com",
    subject: "見積書送付",
    status: "SUCCESS",
    performedAt: new Date(),
  });
});

async function postSearch(body: unknown) {
  const ctx = createExecutionContext();
  const res = await mailLogsRouter.request(
    "/search",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("メール配信ログの検索の応答が mailLogSearchResponseSchema に合う(検査フラグ on)", () => {
  it("page/limit 未指定時は配列で、行の形が合う", async () => {
    const res = await postSearch({});
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(mailLogSearchResponseSchema, body).success).toBe(true);
  });

  it("page/limit 指定時は {data, pagination} で、合う", async () => {
    const res = await postSearch({ page: 1, limit: 10 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(mailLogSearchResponseSchema, body).success).toBe(true);
    expect(body).toHaveProperty("pagination");
  });
});
