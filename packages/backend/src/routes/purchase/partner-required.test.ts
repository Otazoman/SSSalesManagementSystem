import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { count } from "drizzle-orm";
import * as schema from "../../db/schema";
import { purchaseOrdersRouter as purchaseOrdersRouterBase } from "./orders/index";
import { purchaseRecognitionsRouter as purchaseRecognitionsRouterBase } from "./recognitions/index";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../test/support/screen-permission";

// 取引先(partner)は発注・仕入の登録で必須。未指定・空欄で保存すると、無効な取引先のまま書き込まれていた(発注)、
// または NOT NULL 制約の失敗になっていた(仕入)。入力チェックの段階で 400 と日本語の文言を返し、何も書き込まないことを確かめる。
const PARTNER_REQUIRED_MESSAGE = "取引先を選択してください";

const purchaseOrdersRouter = asUserWithScreenPermissions(purchaseOrdersRouterBase, PURCHASE_SCREEN_RESOURCES);
const purchaseRecognitionsRouter = asUserWithScreenPermissions(purchaseRecognitionsRouterBase, PURCHASE_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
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
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

async function callRegister(
  router: typeof purchaseOrdersRouter | typeof purchaseRecognitionsRouter,
  field: string,
  payload: unknown,
) {
  const formData = new FormData();
  formData.append(field, JSON.stringify(payload));
  const ctx = createExecutionContext();
  const res = await router.request("/register", { method: "POST", body: formData }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

// 空の取引先の入力。キーなし・空文字・空白のみは 400 になる
const EMPTY_PARTNER_CASES: Array<[string, Record<string, unknown>]> = [
  ["未指定(キーなし)", {}],
  ["空文字", { partnerId: "" }],
  ["空白のみ", { partnerId: "   " }],
];

describe("発注の登録: 取引先が未指定・空欄なら 400(書き込まない)", () => {
  for (const [label, partial] of EMPTY_PARTNER_CASES) {
    it(`登録: ${label}`, async () => {
      const res = await callRegister(purchaseOrdersRouter, "orderData", {
        title: "テスト発注",
        orderDate: "2026-12-04",
        totalAmount: 0,
        taxAmount: 0,
        items: [],
        ...partial,
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      const [row] = await db.select({ n: count() }).from(schema.orders);
      expect(row.n).toBe(0);
    });
  }
});

describe("仕入の登録: 取引先が未指定・空欄なら 400(書き込まない)", () => {
  for (const [label, partial] of EMPTY_PARTNER_CASES) {
    it(`登録: ${label}`, async () => {
      const res = await callRegister(purchaseRecognitionsRouter, "recognitionData", {
        title: "テスト仕入",
        recognitionDate: "2026-12-04",
        totalAmount: 0,
        taxAmount: 0,
        items: [],
        ...partial,
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      const [row] = await db.select({ n: count() }).from(schema.purchaseRecognitions);
      expect(row.n).toBe(0);
    });
  }

  it("旧名の supplierId だけに取引先があれば、登録は通る(partnerId が無くても 400 にしない)", async () => {
    const res = await callRegister(purchaseRecognitionsRouter, "recognitionData", {
      title: "テスト仕入(supplierId)",
      supplierId: "P-1",
      recognitionDate: "2026-12-04",
      totalAmount: 0,
      taxAmount: 0,
      items: [],
    });
    expect(res.status).toBe(200);
    const [row] = await db.select({ n: count() }).from(schema.purchaseRecognitions);
    expect(row.n).toBe(1);
  });
});
