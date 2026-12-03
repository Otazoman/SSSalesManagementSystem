import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { warehouseContactsRouter as warehouseContactsRouterBase } from "./index";
import {
  warehouseContactListResponseSchema,
  warehouseContactMutationResponseSchema,
} from "shared/master/warehouse-contacts";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 倉庫担当者マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const warehouseContactsRouter = asUserWithScreenPermissions(warehouseContactsRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.warehouseContacts);
  await db.delete(schema.warehouses);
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
  await db.insert(schema.warehouses).values({
    id: "W-1",
    name: "倉庫W-1",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await warehouseContactsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("倉庫担当者マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / (空・1件あり)の応答は warehouseContactListResponseSchema に合う", async () => {
    const empty = await call("/?warehouseId=W-1");
    expect(empty.status).toBe(200);
    expect(v.safeParse(warehouseContactListResponseSchema, await empty.json()).success).toBe(true);

    const created = await postJson("/register", {
      warehouseId: "W-1",
      name: "担当A",
      email: "a@example.com",
      phone: null,
      isEmailTarget: true,
      memo: null,
    });
    expect(created.status).toBe(200);
    expect(v.safeParse(warehouseContactMutationResponseSchema, await created.json()).success).toBe(true);

    const res = await call("/?warehouseId=W-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(warehouseContactListResponseSchema, body).success).toBe(true);
  });

  it("PUT /:id と POST /:id/suspend の応答は warehouseContactMutationResponseSchema に合う", async () => {
    await postJson("/register", {
      warehouseId: "W-1",
      name: "担当A",
      email: null,
      phone: null,
      isEmailTarget: false,
      memo: null,
    });
    const [row] = await db.select().from(schema.warehouseContacts).all();
    const put = await call(`/${row.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "担当B", email: null, phone: null, isEmailTarget: false, memo: null, status: "active" }),
    });
    expect(put.status).toBe(200);
    expect(v.safeParse(warehouseContactMutationResponseSchema, await put.json()).success).toBe(true);

    const suspend = await call(`/${row.id}/suspend`, { method: "POST" });
    expect(suspend.status).toBe(200);
    expect(v.safeParse(warehouseContactMutationResponseSchema, await suspend.json()).success).toBe(true);
  });

  it("POST /:id/suspend の後の DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", {
      warehouseId: "W-1",
      name: "担当A",
      email: "a@example.com",
      phone: null,
      isEmailTarget: true,
      memo: null,
    });
    const list = (await (await call("/?warehouseId=W-1")).json()) as { id: string }[];
    const id = list[0].id;
    expect((await call(`/${id}/suspend`, { method: "POST" })).status).toBe(200);
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
