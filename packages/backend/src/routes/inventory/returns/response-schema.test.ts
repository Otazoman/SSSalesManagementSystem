import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { stockReturnsRouter as stockReturnsRouterBase } from "./index";
import {
  returnMutationResponseSchema,
  returnRecordSchema,
  returnListResponseSchema
} from "shared/inventory/returns";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 返品の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const stockReturnsRouter = asUserWithScreenPermissions(stockReturnsRouterBase, INVENTORY_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.stockTransactions);
  await db.delete(schema.stocks);
  await db.delete(schema.stockReturns);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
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
  await db.insert(schema.locations).values({
    id: "LOC1",
    warehouseId: "WH1",
    name: "A-1",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.locations).values({
    id: "LOC2",
    warehouseId: "WH2",
    name: "B-1",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.stocks).values({
    id: "STOCK1",
    itemId: "ITEM1",
    warehouseId: "WH1",
    locationId: "LOC1",
    lotNumber: "NONE",
    accountCode: "ACC1",
    qualityStatus: "NORMAL",
    quantity: 10,
    updatedAt: now,
  });
});

async function call(path: string, method: string, body?: unknown) {
  const ctx = createExecutionContext();
  const res = await stockReturnsRouter.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("返品の応答が shared の定義に合う(検査フラグ on)", () => {
  it("登録・一覧・詳細・再申請の応答は、それぞれの shared の定義に合う", async () => {
    const reg = await call("/register", "POST", { itemId: "ITEM1", warehouseId: "WH1", locationId: "LOC1", direction: "OUTBOUND", quantity: 3, returnDate: "2026-08-21" });
    expect(reg.status).toBe(200);
    const regBody = await reg.json();
    expect(v.safeParse(returnMutationResponseSchema, regBody).success).toBe(true);
    const id = (regBody as { returnId: string }).returnId;

    const list = await call("/", "GET");
    expect(list.status).toBe(200);
    expect(v.safeParse(returnListResponseSchema, await list.json()).success).toBe(true);

    const detail = await call(`/${id}`, "GET");
    expect(detail.status).toBe(200);
    expect(v.safeParse(returnRecordSchema, await detail.json()).success).toBe(true);

    // 差戻しの状態にしてから、修正して再提出する(承認機能OFFなので即確定)
    await db.update(schema.stockReturns).set({ status: "REMANDED" }).where(eq(schema.stockReturns.id, id));
    const put = await call(`/${id}`, "PUT", { itemId: "ITEM1", warehouseId: "WH1", locationId: "LOC1", direction: "OUTBOUND", quantity: 2, returnDate: "2026-08-21" });
    expect(put.status).toBe(200);
    expect(v.safeParse(returnMutationResponseSchema, await put.json()).success).toBe(true);
  });
});

// CSV一括取込(bulk-register)の成功と、データ行が無い時の 400(検査フラグ on)
describe("返品の CSV 取込の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /bulk-register(成功)の応答は returnMutationResponseSchema に合う", async () => {
    const res = await call("/bulk-register", "POST", { csvData: "itemId,warehouseId,locationId,direction,quantity,returnDate\nITEM1,WH1,LOC1,OUTBOUND,4,2026-08-21\n" });
    expect(res.status).toBe(200);
    expect(v.safeParse(returnMutationResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register: データ行が無い CSV は 400 を返す(成功の形は検査しない)", async () => {
    const res = await call("/bulk-register", "POST", { csvData: "itemId\n" });
    expect(res.status).toBe(400);
  });
});
