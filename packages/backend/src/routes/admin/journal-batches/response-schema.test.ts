import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import * as journalSchema from "../../../db/journal-schema";
import { journalBatchesRouter as journalBatchesRouterBase } from "./index";
import { asUserWithScreenPermissions, ACCOUNTING_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import {
  correctJournalBatchResponseSchema,
  journalBatchDetailResponseSchema,
  journalBatchListResponseSchema,
} from "shared/admin/journal-batches";

// TSK-019 段階D(テスト時の検査): 仕訳バッチの訂正の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

// TSK-008: 書き込みの API は画面の権限を確かめるため、会計の画面の権限を持つユーザーとして呼ぶ
const journalBatchesRouter = asUserWithScreenPermissions(journalBatchesRouterBase, ACCOUNTING_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });
const journalDb = drizzle(env.DB_JOURNAL, { schema: journalSchema });
const now = new Date();

beforeEach(async () => {
  await journalDb.delete(journalSchema.journalLines);
  await journalDb.delete(journalSchema.journalBatches);
  await db.delete(schema.accounts);
  await db.delete(schema.users);

  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.accounts).values([
    { code: "ACC_OLD", name: "旧勘定科目", status: "active", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
    { code: "ACC_NEW", name: "新勘定科目", status: "active", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
    { code: "2111", name: "買掛金", status: "active", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
  ]);
});

async function seedBatch(id: string) {
  await journalDb.insert(journalSchema.journalBatches).values({
    id,
    entryDate: now,
    description: "仕入[SR-1]",
    sourceType: "purchase_recognition",
    sourceRefId: "SR-1",
    eventType: "PURCHASE",
    totalDebitAmount: 11000,
    totalCreditAmount: 11000,
    postedById: "EMP001",
    postedAt: now,
  });
  await journalDb.insert(journalSchema.journalLines).values([
    { id: `${id}-L1`, batchId: id, lineNo: 1, side: "DEBIT", accountCode: "ACC_OLD", accountName: "旧勘定科目", amount: 11000 },
    { id: `${id}-L2`, batchId: id, lineNo: 2, side: "CREDIT", accountCode: "2111", accountName: "買掛金", amount: 11000 },
  ]);
}

describe("仕訳バッチの訂正の応答が correctJournalBatchResponseSchema に合う(検査フラグ on)", () => {
  it("POST /:id/correct の応答は correctJournalBatchResponseSchema に合う", async () => {
    await seedBatch("B-S1");
    const ctx = createExecutionContext();
    const res = await journalBatchesRouter.request(
      "/B-S1/correct",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lines: [
            { lineId: "B-S1-L1", accountCode: "ACC_NEW" },
            { lineId: "B-S1-L2", accountCode: "2111" },
          ],
        }),
      },
      validatingEnv,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(correctJournalBatchResponseSchema, body).success).toBe(true);
  });
});

describe("仕訳バッチの一覧・詳細の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / の応答は journalBatchListResponseSchema に合う", async () => {
    await seedBatch("B-L1");
    const ctx = createExecutionContext();
    const res = await journalBatchesRouter.request("/", { method: "GET" }, validatingEnv, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    expect(v.safeParse(journalBatchListResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET /:id の応答は journalBatchDetailResponseSchema に合う", async () => {
    await seedBatch("B-D1");
    const ctx = createExecutionContext();
    const res = await journalBatchesRouter.request("/B-D1", { method: "GET" }, validatingEnv, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    expect(v.safeParse(journalBatchDetailResponseSchema, await res.json()).success).toBe(true);
  });
});
