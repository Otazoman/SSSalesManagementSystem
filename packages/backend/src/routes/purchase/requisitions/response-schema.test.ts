import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { purchaseRequisitionsRouter as purchaseRequisitionsRouterBase } from "./index";
import {
  purchaseRequisitionListResponseSchema,
  purchaseRequisitionDetailSchema,
  registerPurchaseRequisitionResponseSchema,
} from "shared/purchase/requisitions";
import * as v from "valibot";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// 段階D(documents): 購買申請の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const router = asUserWithScreenPermissions(purchaseRequisitionsRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.purchaseRequestAttachments);
  await db.delete(schema.purchaseRequestItems);
  await db.delete(schema.purchaseRequests);
  await db.delete(schema.departments);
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
  await db.insert(schema.departments).values({
    surrogateId: "dept-a",
    id: "D001",
    name: "資材部",
    validFrom: now,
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

async function registerOne() {
  const formData = new FormData();
  formData.append(
    "requisitionData",
    JSON.stringify({
      title: "事務用品購入",
      departmentSurrogateId: "dept-a",
      items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, estimatedUnitPrice: 500 }],
      attachments: [{ fileName: "見積書", storageType: "GOOGLE_DRIVE", externalUrl: "https://example.com/quote" }],
    }),
  );
  const res = await call("/register", { method: "POST", body: formData });
  expect(res.status).toBe(200);
  return (await res.json()) as { id: string };
}

describe("購買申請の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerPurchaseRequisitionResponseSchema に合う", async () => {
    const body = await registerOne();
    expect(body.id).toBeTruthy();
  });

  it("GET / (配列)の応答は purchaseRequisitionListResponseSchema に合う(空・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(purchaseRequisitionListResponseSchema, await empty.json()).success).toBe(true);

    await registerOne();
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(purchaseRequisitionListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は purchaseRequisitionListResponseSchema に合う", async () => {
    await registerOne();
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(purchaseRequisitionListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id の応答(明細・添付込み)は purchaseRequisitionDetailSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(1);
    expect(body.attachments).toHaveLength(1);
    expect(v.safeParse(purchaseRequisitionDetailSchema, body).success).toBe(true);
  });
});
