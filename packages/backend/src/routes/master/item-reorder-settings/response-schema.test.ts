import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { itemReorderSettingsRouter as itemReorderSettingsRouterBase } from "./index";
import {
  itemReorderSettingListResponseSchema,
  itemReorderLowStockCandidatesResponseSchema,
  registerItemReorderSettingResponseSchema,
  itemReorderSettingMessageResponseSchema,
} from "shared/master/item-reorder-settings";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 発注点/安全在庫マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const itemReorderSettingsRouter = asUserWithScreenPermissions(itemReorderSettingsRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date();

beforeEach(async () => {
  await db.delete(schema.itemReorderSettings);
  await db.delete(schema.items);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.units);
  await db.delete(schema.accounts);

  await db.insert(schema.units).values({ code: "PCS", name: "個", createdBy: "op-1", createdAt: now, updatedBy: "op-1", updatedAt: now });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", createdBy: "op-1", createdAt: now, updatedBy: "op-1", updatedAt: now });
  await db.insert(schema.warehouses).values({ id: "WH-1", name: "倉庫1", createdBy: "op-1", createdAt: now, updatedBy: "op-1", updatedAt: now });
  await db.insert(schema.items).values({
    id: "ITEM-A",
    name: "品目A",
    baseUnitCode: "PCS",
    accountCode: "ACC1",
    createdBy: "op-1",
    createdAt: now,
    updatedBy: "op-1",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await itemReorderSettingsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const sendJson = (path: string, body: unknown, method = "POST") =>
  call(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("発注点/安全在庫マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerItemReorderSettingResponseSchema に合う", async () => {
    const res = await sendJson("/register", { itemId: "ITEM-A", warehouseId: "WH-1", reorderPoint: 5, safetyStock: 2 });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerItemReorderSettingResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /:id の応答は itemReorderSettingMessageResponseSchema に合う", async () => {
    const reg = await sendJson("/register", { itemId: "ITEM-A", warehouseId: "WH-1", reorderPoint: 5, safetyStock: 2 });
    const { id } = (await reg.json()) as { id: string };
    const res = await sendJson(`/${id}`, { itemId: "ITEM-A", warehouseId: "WH-1", reorderPoint: 6, safetyStock: 2 }, "PUT");
    expect(res.status).toBe(200);
    expect(v.safeParse(itemReorderSettingMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / の応答は itemReorderSettingListResponseSchema に合う(0件・1件)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(itemReorderSettingListResponseSchema, await empty.json()).success).toBe(true);

    await sendJson("/register", { itemId: "ITEM-A", warehouseId: "WH-1", reorderPoint: 5, safetyStock: 2 });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(itemReorderSettingListResponseSchema, body).success).toBe(true);
  });

  it("GET /low-stock-candidates の応答は itemReorderLowStockCandidatesResponseSchema に合う(0件・1件)", async () => {
    const empty = await call("/low-stock-candidates");
    expect(empty.status).toBe(200);
    expect(v.safeParse(itemReorderLowStockCandidatesResponseSchema, await empty.json()).success).toBe(true);

    // 在庫 0 で発注点 5 → 候補になる(承認 OFF の時は active で登録される)
    await sendJson("/register", { itemId: "ITEM-A", warehouseId: "WH-1", reorderPoint: 5, safetyStock: 2 });
    const res = await call("/low-stock-candidates");
    expect(res.status).toBe(200);
    expect(v.safeParse(itemReorderLowStockCandidatesResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    const reg = await sendJson("/register", { itemId: "ITEM-A", warehouseId: "WH-1", reorderPoint: 5, safetyStock: 2 });
    const { id } = (await reg.json()) as { id: string };
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("発注点/安全在庫マスタのCSV取込の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("POST /bulk-register (ヘッダーのみ) の応答は successMessageResponseSchema に合う", async () => {
    const formData = new FormData();
    formData.append("file", new File(["itemId,warehouseId,reorderPoint,safetyStock,memo\n"], "settings.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: formData });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

});
