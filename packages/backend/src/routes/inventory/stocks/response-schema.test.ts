import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { stocksRouter } from "./index";
import { stockListResponseSchema } from "shared/inventory/stocks";

// TSK-019 段階D(テスト時の検査): 現在庫一覧の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。

const db = drizzle(env.DB, { schema });
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

async function call(path: string) {
  const ctx = createExecutionContext();
  const res = await stocksRouter.request(path, {}, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

beforeEach(async () => {
  await db.delete(schema.stocks);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);

  const now = new Date();
  const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", ...audit });
  await db.insert(schema.items).values({ id: "ITEM1", name: "テスト品目", baseUnitCode: "PCS", accountCode: "ACC1", ...audit });
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...audit });
  await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "A-1", ...audit });
  await db.insert(schema.stocks).values({
    id: "STOCK-1",
    itemId: "ITEM1",
    warehouseId: "WH1",
    locationId: "LOC1",
    lotNumber: "NONE",
    accountCode: "ACC1",
    qualityStatus: "NORMAL",
    quantity: 3,
    updatedAt: now,
  });
});

describe("GET / (現在庫一覧) の応答が shared の定義に合う(検査フラグ on)", () => {
  it("page/limit 未指定の配列の応答が合う", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(stockListResponseSchema, body).success).toBe(true);
  });

  it("page/limit 指定の {data, pagination} の応答が合う", async () => {
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(stockListResponseSchema, body).success).toBe(true);
  });
});
