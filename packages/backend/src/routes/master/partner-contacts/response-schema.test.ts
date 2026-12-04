import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { partnerContactsRouter as partnerContactsRouterBase } from "./index";
import {
  partnerContactListResponseSchema,
  registerPartnerContactResponseSchema,
} from "shared/master/partner-contacts";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 取引先担当者マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const router = asUserWithScreenPermissions(partnerContactsRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.partnerContactDocumentTypes);
  await db.delete(schema.partnerContacts);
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
  await db.insert(schema.partners).values({
    id: "P-1",
    name: "取引先P-1",
    status: "active",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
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

const contactBody = {
  id: "C-1",
  partnerId: "P-1",
  contactType: "SALES",
  internalUserId: null,
  name: "担当者1",
  email: "a@example.com",
  phone: null,
  fax: null,
  departmentName: null,
  isEmailTarget: true,
  memo: null,
};

describe("取引先担当者マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerPartnerContactResponseSchema に合う", async () => {
    const res = await postJson("/register", contactBody);
    expect(res.status).toBe(200);
    expect(v.safeParse(registerPartnerContactResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は partnerContactListResponseSchema に合う(空・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(partnerContactListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", contactBody);
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(partnerContactListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は partnerContactListResponseSchema に合う", async () => {
    await postJson("/register", contactBody);
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(partnerContactListResponseSchema, body).success).toBe(true);
  });

  it("POST /:id/suspend の後の DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", contactBody);
    expect((await call("/C-1/suspend", { method: "POST" })).status).toBe(200);
    const res = await call("/C-1", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register (CSV取込) (ヘッダーのみ) の応答は successMessageResponseSchema に合う", async () => {
    const form = new FormData();
    form.append("file", new File(["id,partnerId,contactType,internalUserId,name,email,phone,fax,departmentName,isEmailTarget,memo\n"], "contacts.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("取引先担当者マスタの更新・無効化の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("PUT /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", contactBody);
    const res = await call("/C-1", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...contactBody, name: "担当者1(改)", status: "active", documentTypes: [] }) });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", contactBody);
    const res = await call("/C-1/suspend", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

});
