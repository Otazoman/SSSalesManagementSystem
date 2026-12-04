import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../db/schema";
import { documentCompletionRouter as documentCompletionRouterBase } from "./index";
import { asUserWithScreenPermissions, BUSINESS_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import {
  documentCompletionGetResponseSchema,
  documentCompletionSetResponseSchema,
} from "shared/progress/document-completion";

// 伝票の「完了/進行中」の手動設定の応答が、shared の定義(valibot)に合うことを確かめる(ENABLE_RESPONSE_VALIDATION="true")
const documentCompletionRouter = asUserWithScreenPermissions(documentCompletionRouterBase, BUSINESS_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-01T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

beforeEach(async () => {
  await db.delete(schema.documentCompletionOverrides);
  await db.delete(schema.quotes);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001", employeeNumber: "EMP001", email: "emp001@example.com", name: "営業太郎", createdAt: now, updatedAt: now,
  });
  await db.insert(schema.partners).values({ id: "P-1", name: "テスト商事", type: "CUSTOMER", ...audit });
  await db.insert(schema.quotes).values({
    id: "Q-1", title: "見積", partnerId: "P-1", quoteDate: now, status: "APPROVED", totalAmount: 0, taxAmount: 0, ...audit,
  } as never);
});

async function call(path: string, method = "GET", body?: unknown) {
  const ctx = createExecutionContext();
  const res = await documentCompletionRouter.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("伝票の「完了/進行中」の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET /quote/Q-1 の応答は documentCompletionGetResponseSchema に合う", async () => {
    const res = await call("/quote/Q-1");
    expect(res.status).toBe(200);
    expect(v.safeParse(documentCompletionGetResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT(完了に設定・解除)の応答は documentCompletionSetResponseSchema に合う", async () => {
    const set = await call("/quote/Q-1", "PUT", { forcedState: "COMPLETED" });
    expect(set.status).toBe(200);
    expect(v.safeParse(documentCompletionSetResponseSchema, await set.json()).success).toBe(true);

    const cleared = await call("/quote/Q-1", "PUT", { forcedState: null });
    expect(cleared.status).toBe(200);
    expect(v.safeParse(documentCompletionSetResponseSchema, await cleared.json()).success).toBe(true);
  });
});
