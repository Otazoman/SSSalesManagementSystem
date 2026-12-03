import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { journalPostingRulesRouter as journalPostingRulesRouterBase } from "./index";
import { journalPostingRuleListResponseSchema } from "shared/master/journal-posting-rules";
import * as v from "valibot";
import { asUserWithScreenPermissions, ACCOUNTING_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 仕訳ルールマスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const journalPostingRulesRouter = asUserWithScreenPermissions(journalPostingRulesRouterBase, ACCOUNTING_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.journalPostingPatterns);
  await db.delete(schema.journalPostingRules);
  await db.delete(schema.accounts);
  await db.delete(schema.users);
  const now = new Date();
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.accounts).values([
    { code: "1181", name: "仮払消費税", status: "active", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
    { code: "2101", name: "買掛金", status: "active", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
    { code: "5101", name: "仕入高", status: "active", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
  ]);
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await journalPostingRulesRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("仕訳ルールマスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / (未設定の事象を含む全件)は journalPostingRuleListResponseSchema に合う", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(journalPostingRuleListResponseSchema, body).success).toBe(true);
  });

  it("PUT の後も GET / は journalPostingRuleListResponseSchema に合う(設定済みの行・組あり)", async () => {
    const put = await call("/PURCHASE", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        variableAccountFallbackCode: "5101",
        taxAccountCode: "1181",
        payableAccountCode: "2101",
        enabled: false,
      }),
    });
    expect(put.status).toBe(200);

    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(journalPostingRuleListResponseSchema, body).success).toBe(true);
  });
});

describe("仕訳ルールマスタの更新の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("PUT /:eventType の応答は successMessageResponseSchema に合う", async () => {
    const res = await call("/PURCHASE", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ variableAccountFallbackCode: "5101", taxAccountCode: "1181", payableAccountCode: "2101", enabled: false }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

});
