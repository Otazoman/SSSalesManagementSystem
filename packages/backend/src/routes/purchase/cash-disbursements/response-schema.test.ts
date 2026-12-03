import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { cashDisbursementsRouter as cashDisbursementsRouterBase } from "./index";
import {
  cashDisbursementListResponseSchema,
  cashDisbursementRecordSchema,
  registerCashDisbursementResponseSchema,
} from "shared/purchase/cash-disbursements";
import * as v from "valibot";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 単体支払の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const cashDisbursementsRouter = asUserWithScreenPermissions(cashDisbursementsRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };

beforeEach(async () => {
  await db.delete(schema.refunds);
  await db.delete(schema.cashDisbursements);
  await db.delete(schema.journalPostingEvents);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先1", ...audit });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await cashDisbursementsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("単体支払の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerCashDisbursementResponseSchema に合う", async () => {
    const res = await postJson("/register", { partnerId: "P-1", disbursementDate: now.toISOString(), amount: 1000 });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerCashDisbursementResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列・返金の額つき)の応答は cashDisbursementListResponseSchema に合う(0件・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(cashDisbursementListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", { partnerId: "P-1", disbursementDate: now.toISOString(), amount: 1000 });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(cashDisbursementListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は cashDisbursementRecordSchema に合う", async () => {
    const reg = (await (await postJson("/register", { partnerId: "P-1", disbursementDate: now.toISOString(), amount: 1000 })).json()) as {
      id: string;
    };
    const res = await call(`/${reg.id}`);
    expect(res.status).toBe(200);
    expect(v.safeParse(cashDisbursementRecordSchema, await res.json()).success).toBe(true);
  });
});
