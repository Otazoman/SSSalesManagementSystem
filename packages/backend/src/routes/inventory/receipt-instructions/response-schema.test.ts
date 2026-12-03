import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { receiptInstructionsRouter as receiptInstructionsRouterBase } from "./index";
import {
  receiptInstructionDetailResponseSchema,
  receiptInstructionListResponseSchema,
  receiptInstructionSubmitResponseSchema,
} from "shared/inventory/receipt-instructions";
import * as v from "valibot";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 入荷指示の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const receiptInstructionsRouter = asUserWithScreenPermissions(receiptInstructionsRouterBase, INVENTORY_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.itemReceiptInstructionItems);
  await db.delete(schema.itemReceiptInstructions);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.partners);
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
  await db.insert(schema.units).values({
    code: "PCS",
    name: "個",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.accounts).values({
    code: "ACC1",
    name: "品目",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.items).values({
    id: "ITEM1",
    name: "テスト品目",
    baseUnitCode: "PCS",
    accountCode: "ACC1",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.warehouses).values({
    id: "WH1",
    name: "本社倉庫",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.warehouses).values({
    id: "WH2",
    name: "外部倉庫",
    warehouseType: "EXTERNAL",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.partners).values({
    id: "PARTNER1",
    name: "テスト仕入先",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await receiptInstructionsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const createBody = {
  partnerId: "PARTNER1",
  warehouseId: "WH2",
  instructedReceiveDate: "2026-08-25",
  items: [{ itemId: "ITEM1", instructedQuantity: 10 }],
};

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("入荷指示の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は receiptInstructionSubmitResponseSchema に合う", async () => {
    const res = await postJson("/register", createBody);
    expect(res.status).toBe(200);
    expect(v.safeParse(receiptInstructionSubmitResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (一覧)の応答は receiptInstructionListResponseSchema に合う", async () => {
    await postJson("/register", createBody);
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(receiptInstructionListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は receiptInstructionDetailResponseSchema に合う", async () => {
    const created = await postJson("/register", createBody);
    const { headerId } = (await created.json()) as { headerId: string };
    const res = await call(`/${headerId}`);
    expect(res.status).toBe(200);
    expect(v.safeParse(receiptInstructionDetailResponseSchema, await res.json()).success).toBe(true);
  });
});
