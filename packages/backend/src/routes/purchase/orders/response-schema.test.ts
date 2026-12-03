import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { purchaseOrdersRouter as purchaseOrdersRouterBase } from "./index";
import {
  purchaseOrderListResponseSchema,
  purchaseOrderDetailSchema,
  registerPurchaseOrderResponseSchema,
} from "shared/purchase/orders";
import * as v from "valibot";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// 段階D(documents): 発注の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const router = asUserWithScreenPermissions(purchaseOrdersRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.orderAttachments);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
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

async function registerOne() {
  const formData = new FormData();
  formData.append(
    "orderData",
    JSON.stringify({
      title: "事務用品発注",
      orderDate: "2026-12-01",
      items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, unitPrice: 500 }],
      attachments: [{ fileName: "注文書", storageType: "GOOGLE_DRIVE", externalUrl: "https://example.com/order" }],
    }),
  );
  const res = await call("/register", { method: "POST", body: formData });
  expect(res.status).toBe(200);
  return (await res.json()) as { id: string; success: boolean };
}

describe("発注の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerPurchaseOrderResponseSchema に合う", async () => {
    const body = await registerOne();
    expect(v.safeParse(registerPurchaseOrderResponseSchema, body).success).toBe(true);
  });

  it("GET / (配列)の応答は purchaseOrderListResponseSchema に合う(空・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(purchaseOrderListResponseSchema, await empty.json()).success).toBe(true);

    await registerOne();
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(purchaseOrderListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は purchaseOrderListResponseSchema に合う", async () => {
    await registerOne();
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(purchaseOrderListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id の応答(明細・添付・前払の支払なし)は purchaseOrderDetailSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(1);
    expect(body.attachments).toHaveLength(1);
    expect(body.advancePayment).toBeNull();
    expect(v.safeParse(purchaseOrderDetailSchema, body).success).toBe(true);
  });
});
