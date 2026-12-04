import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { partnerDeliveryDestinationsRouter as partnerDeliveryDestinationsRouterBase } from "./index";
import {
  partnerDeliveryDestinationListResponseSchema,
  registerPartnerDeliveryDestinationResponseSchema,
} from "shared/master/partner-delivery-destinations";
import { successMessageSchema } from "../../../platform/openapi/describe-route";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 納品先マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const router = asUserWithScreenPermissions(partnerDeliveryDestinationsRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.partnerDeliveryDestinations);
  await db.delete(schema.partners);
  const now = new Date();
  await db.insert(schema.partners).values({
    id: "PARTNER-1",
    name: "取引先1",
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await router.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("納品先マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerPartnerDeliveryDestinationResponseSchema に合う", async () => {
    const res = await postJson("/register", { partnerId: "PARTNER-1", name: "東京支店" });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerPartnerDeliveryDestinationResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は partnerDeliveryDestinationListResponseSchema に合う(空・1件あり)", async () => {
    const empty = await call("/?partnerId=PARTNER-1");
    expect(empty.status).toBe(200);
    expect(v.safeParse(partnerDeliveryDestinationListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", { partnerId: "PARTNER-1", name: "東京支店", postalCode: "100-0001" });
    const res = await call("/?partnerId=PARTNER-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(partnerDeliveryDestinationListResponseSchema, body).success).toBe(true);
  });

  it("PUT /:id と POST /:id/suspend の応答は { success, message } に合う", async () => {
    const reg = (await (await postJson("/register", { partnerId: "PARTNER-1", name: "東京支店" })).json()) as { id: string };
    const put = await call(`/${reg.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "大阪支店", status: "active" }),
    });
    expect(put.status).toBe(200);
    expect(v.safeParse(successMessageSchema, await put.json()).success).toBe(true);

    const suspend = await call(`/${reg.id}/suspend`, { method: "POST" });
    expect(suspend.status).toBe(200);
    expect(v.safeParse(successMessageSchema, await suspend.json()).success).toBe(true);
  });

  it("POST /:id/suspend の後の DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    const reg = await postJson("/register", { partnerId: "PARTNER-1", name: "東京支店" });
    const { id } = (await reg.json()) as { id: string };
    expect((await call(`/${id}/suspend`, { method: "POST" })).status).toBe(200);
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("納品先マスタの更新・無効化の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("PUT /:id の応答は successMessageResponseSchema に合う", async () => {
    const reg = (await (await postJson("/register", { partnerId: "PARTNER-1", name: "東京支店" })).json()) as { id: string };
    const res = await call(`/${reg.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "大阪支店", status: "active" }) });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend の応答は successMessageResponseSchema に合う", async () => {
    const reg = (await (await postJson("/register", { partnerId: "PARTNER-1", name: "東京支店" })).json()) as { id: string };
    const res = await call(`/${reg.id}/suspend`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

});
