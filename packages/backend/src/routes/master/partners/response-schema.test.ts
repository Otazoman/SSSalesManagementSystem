import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { partnersRouter as partnersRouterBase } from "./index";
import {
  partnerListResponseSchema,
  registerPartnerResponseSchema,
} from "shared/master/partners";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { attachmentUploadResponseSchema } from "shared/master/partners";

// TSK-019 段階D(テスト時の検査): 取引先マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const router = asUserWithScreenPermissions(partnersRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.partnerBankAccounts);
  await db.delete(schema.partnerAttachments);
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
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await router.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// 添付(URL)と振込先口座を1件ずつ持つ取引先(応答の添付・口座の形も検査する)
const partnerBody = {
  id: "P-1",
  name: "取引先1",
  type: "CUSTOMER",
  creditLimit: 1000,
  status: "active",
  attachments: [{ fileName: "a.pdf", storageType: "URL", externalUrl: "https://example.com/a.pdf", fileType: "OTHER" }],
  bankAccounts: [
    {
      bankName: "銀行A",
      branchName: "支店A",
      accountNumber: "1234567",
      accountHolderName: "ヤマダ",
      isDefault: true,
    },
  ],
};

describe("取引先マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerPartnerResponseSchema に合う", async () => {
    const res = await postJson("/register", partnerBody);
    expect(res.status).toBe(200);
    expect(v.safeParse(registerPartnerResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は partnerListResponseSchema に合う(空・1件あり。添付・口座つき)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(partnerListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", partnerBody);
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(partnerListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は partnerListResponseSchema に合う", async () => {
    await postJson("/register", partnerBody);
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(partnerListResponseSchema, body).success).toBe(true);
  });

  it("POST /bulk-register (CSV取込) (ヘッダーのみ) の応答は successMessageResponseSchema に合う", async () => {
    const form = new FormData();
    form.append("file", new File(["id,name,type,postalCode,address,phone,fax,creditLimit,closingDay,paymentMonthOffset,paymentDay,paymentMethod,status,memo\n"], "partners.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("取引先マスタの更新・無効化・物理削除・添付アップロードの応答が shared の定義に合う(検査フラグ on)", () => {
  it("PUT /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", partnerBody);
    const res = await call("/P-1", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...partnerBody, id: undefined, name: "取引先1(改)" }) });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", partnerBody);
    const res = await call("/P-1/suspend", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id/purge の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", partnerBody);
    expect((await call("/P-1/suspend", { method: "POST" })).status).toBe(200);
    const res = await call("/P-1/purge", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /upload (添付ファイル) の応答は attachmentUploadResponseSchema に合う", async () => {
    const form = new FormData();
    form.append("file", new File(["dummy"], "a.pdf", { type: "application/pdf" }));
    const res = await call("/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(attachmentUploadResponseSchema, await res.json()).success).toBe(true);
  });

});
