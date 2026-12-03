import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { quotesRouter as quotesRouterBase } from "./index";
import {
  quoteListResponseSchema,
  quoteDetailResponseSchema,
  quoteMutationResponseSchema,
} from "shared/sales/quotes";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 見積の実際の応答(一覧・詳細・登録)が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const quotesRouter = asUserWithScreenPermissions(quotesRouterBase, SALES_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-10T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.quoteAttachments);
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "emp001@example.com",
    name: "テスト",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({
    id: "P-1",
    name: "取引先1",
    type: "CUSTOMER",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await quotesRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function registerOne() {
  const formData = new FormData();
  formData.append(
    "quoteData",
    JSON.stringify({
      title: "事務用品見積",
      partnerId: "P-1",
      quoteDate: "2026-12-01",
      items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, unitPrice: 500 }],
      attachments: [{ fileName: "見積書", storageType: "GOOGLE_DRIVE", externalUrl: "https://example.com/quote" }],
    }),
  );
  const res = await call("/register", { method: "POST", body: formData });
  expect(res.status).toBe(200);
  return (await res.json()) as { id: string; success: boolean; message: string };
}

describe("見積の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は quoteMutationResponseSchema に合う", async () => {
    const body = await registerOne();
    expect(v.safeParse(quoteMutationResponseSchema, body).success).toBe(true);
  });

  it("GET / (配列)の応答は quoteListResponseSchema に合う(空・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(quoteListResponseSchema, await empty.json()).success).toBe(true);

    await registerOne();
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(quoteListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は quoteListResponseSchema に合う", async () => {
    await registerOne();
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(quoteListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id の応答(明細・添付)は quoteDetailResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(1);
    expect(body.attachments).toHaveLength(1);
    expect(v.safeParse(quoteDetailResponseSchema, body).success).toBe(true);
  });
});
