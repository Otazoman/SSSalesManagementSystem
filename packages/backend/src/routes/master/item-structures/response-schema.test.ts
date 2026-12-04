import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { itemStructuresRouter as itemStructuresRouterBase } from "./index";
import {
  itemStructureListResponseSchema,
  registerItemStructureResponseSchema,
  itemStructureMessageResponseSchema,
  itemStructureActiveParentsResponseSchema,
} from "shared/master/item-structures";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 品目構成(BOM)の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const itemStructuresRouter = asUserWithScreenPermissions(itemStructuresRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.itemStructures);
  await db.delete(schema.itemPrices);
  await db.delete(schema.itemAttachments);
  await db.delete(schema.items);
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
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
  for (const id of ["ITEM-A", "ITEM-B"]) {
    await db.insert(schema.items).values({
      id,
      name: `品目${id}`,
      baseUnitCode: "PCS",
      status: "active",
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
  }
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await itemStructuresRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const sendJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("品目構成(BOM)の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerItemStructureResponseSchema に合う", async () => {
    const res = await sendJson("/register", { parentItemId: "ITEM-A", childItemId: "ITEM-B", revision: "2.0" });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerItemStructureResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend の応答は itemStructureMessageResponseSchema に合う", async () => {
    const reg = await sendJson("/register", { parentItemId: "ITEM-A", childItemId: "ITEM-B", revision: "2.0" });
    const { id } = (await reg.json()) as { id: string };
    const res = await call(`/${id}/suspend`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(itemStructureMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列・1件あり)の応答は itemStructureListResponseSchema に合う", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(itemStructureListResponseSchema, await empty.json()).success).toBe(true);

    await sendJson("/register", { parentItemId: "ITEM-A", childItemId: "ITEM-B", revision: "2.0" });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(itemStructureListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は itemStructureListResponseSchema に合う", async () => {
    await sendJson("/register", { parentItemId: "ITEM-A", childItemId: "ITEM-B", revision: "2.0" });
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(itemStructureListResponseSchema, body).success).toBe(true);
  });

  it("GET /active-parents の応答は itemStructureActiveParentsResponseSchema に合う(0件・1件)", async () => {
    const empty = await call("/active-parents");
    expect(empty.status).toBe(200);
    expect(v.safeParse(itemStructureActiveParentsResponseSchema, await empty.json()).success).toBe(true);

    await sendJson("/register", { parentItemId: "ITEM-A", childItemId: "ITEM-B", revision: "2.0" });
    const res = await call("/active-parents");
    expect(res.status).toBe(200);
    expect(v.safeParse(itemStructureActiveParentsResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend の後の DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    const reg = await sendJson("/register", { parentItemId: "ITEM-A", childItemId: "ITEM-B", revision: "2.0" });
    const { id } = (await reg.json()) as { id: string };
    expect((await call(`/${id}/suspend`, { method: "POST" })).status).toBe(200);
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register (CSV取込) (ヘッダーのみ) の応答は successMessageResponseSchema に合う", async () => {
    const form = new FormData();
    form.append("file", new File(["id,parentItemId,childItemId,quantityRequired,revision,validFrom,validTo,memo\n"], "bom.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
