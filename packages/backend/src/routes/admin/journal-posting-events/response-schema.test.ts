import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import * as journalSchema from "../../../db/journal-schema";
import { journalPostingEventsRouter as journalPostingEventsRouterBase } from "./index";
import { asUserWithScreenPermissions, ACCOUNTING_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { journalPostingEventListResponseSchema, journalPostingRetryResponseSchema } from "shared/admin/journal-posting-events";

// TSK-019 段階D(テスト時の検査): 仕訳の再転記の応答が、shared の定義(valibot)に合うことを確かめる(成功・失敗の両方)
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
// TSK-008: 書き込みの API は画面の権限を確かめるため、会計の画面の権限を持つユーザーとして呼ぶ
const journalPostingEventsRouter = asUserWithScreenPermissions(journalPostingEventsRouterBase, ACCOUNTING_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });
const journalDb = drizzle(env.DB_JOURNAL, { schema: journalSchema });
const now = new Date();

beforeEach(async () => {
  await journalDb.delete(journalSchema.journalLines);
  await journalDb.delete(journalSchema.journalBatches);
  await db.delete(schema.journalPostingEvents);
});

async function seedEvent(id: string, lines: { side: "DEBIT" | "CREDIT"; accountCode: string; accountName: string; amount: number }[]) {
  await db.insert(schema.journalPostingEvents).values({
    id,
    sourceType: "purchase_order",
    sourceRefId: "PO-1",
    eventType: "PREPAYMENT",
    payload: JSON.stringify({ entryDate: now.toISOString(), description: "発注[PO-1]の前払", lines }),
    status: "FAILED",
    errorMessage: "テスト用の失敗理由",
    requestedById: "EMP001",
    requestedAt: now,
  });
}

async function callRetry(id: string) {
  const ctx = createExecutionContext();
  const res = await journalPostingEventsRouter.request(`/${id}/retry`, { method: "POST" }, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("仕訳の再転記の応答が journalPostingRetryResponseSchema に合う(検査フラグ on)", () => {
  it("成功時の応答が合う", async () => {
    await seedEvent("E-OK", [
      { side: "DEBIT", accountCode: "1151", accountName: "前渡金", amount: 10000 },
      { side: "CREDIT", accountCode: "1111", accountName: "現金預金", amount: 10000 },
    ]);
    const res = await callRetry("E-OK");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, message: "再転記しました" });
    expect(v.safeParse(journalPostingRetryResponseSchema, body).success).toBe(true);
  });
});

describe("仕訳起票イベント一覧の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / の応答は journalPostingEventListResponseSchema に合う", async () => {
    await seedEvent("E-LIST", [
      { side: "DEBIT", accountCode: "1151", accountName: "前渡金", amount: 10000 },
      { side: "CREDIT", accountCode: "1111", accountName: "現金預金", amount: 10000 },
    ]);
    const ctx = createExecutionContext();
    const res = await journalPostingEventsRouter.request("/", { method: "GET" }, validatingEnv, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body) && body.length === 1).toBe(true);
    expect(v.safeParse(journalPostingEventListResponseSchema, body).success).toBe(true);
  });
});
