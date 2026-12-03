import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { purchaseRecognitionsRouter as purchaseRecognitionsRouterBase } from "./index";
import {
  purchaseRecognitionListResponseSchema,
  purchaseRecognitionDetailResponseSchema,
  purchaseRecognitionMutationResponseSchema,
} from "shared/purchase/recognitions";
import * as v from "valibot";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 仕入の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const purchaseRecognitionsRouter = asUserWithScreenPermissions(purchaseRecognitionsRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

beforeEach(async () => {
  await db.delete(schema.purchaseRecognitionAttachments);
  await db.delete(schema.purchaseRecognitionReceipts);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.taxCategories);
  await db.delete(schema.units);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));

  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({ id: "P-1", name: "仕入先1", ...audit });
  await db.insert(schema.units).values({ code: "EA", name: "個", ...audit });
  await db.insert(schema.taxCategories).values({ code: "TAX_10", name: "10%標準税率", taxType: "STANDARD", taxRate: 0.1 });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await purchaseRecognitionsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

// 仕入を1件登録する(POST /register は multipart の recognitionData を受ける)
async function register(): Promise<Response> {
  const fd = new FormData();
  fd.append(
    "recognitionData",
    JSON.stringify({
      title: "テスト仕入",
      partnerId: "P-1",
      recognitionDate: now.toISOString(),
      totalAmount: 11000,
      taxAmount: 1000,
      items: [{ itemId: "ITEM-1", itemName: "品目A", quantity: 1, unitPrice: 10000, taxCategoryCode: "TAX_10" }],
    }),
  );
  return call("/register", { method: "POST", body: fd });
}

describe("仕入の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は purchaseRecognitionMutationResponseSchema に合う", async () => {
    const res = await register();
    expect(res.status).toBe(200);
    expect(v.safeParse(purchaseRecognitionMutationResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は purchaseRecognitionListResponseSchema に合う(0件・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(purchaseRecognitionListResponseSchema, await empty.json()).success).toBe(true);

    await register();
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(purchaseRecognitionListResponseSchema, body).success).toBe(true);
  });

  it("GET / (page・limit 指定)の応答は {data, pagination} として purchaseRecognitionListResponseSchema に合う", async () => {
    await register();
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(false);
    expect(v.safeParse(purchaseRecognitionListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は purchaseRecognitionDetailResponseSchema に合う", async () => {
    const reg = (await (await register()).json()) as { id: string };
    const res = await call(`/${reg.id}`);
    expect(res.status).toBe(200);
    expect(v.safeParse(purchaseRecognitionDetailResponseSchema, await res.json()).success).toBe(true);
  });
});
