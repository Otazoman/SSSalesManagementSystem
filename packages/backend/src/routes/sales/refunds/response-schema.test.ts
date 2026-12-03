import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { refundsRouter as refundsRouterBase } from "./index";
import { cashReceiptsRouter as cashReceiptsRouterBase } from "../cash-receipts/index";
import {
  refundListResponseSchema,
  registerRefundResponseSchema,
  deleteRefundResponseSchema,
} from "shared/sales/refunds";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 返金の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const refundsRouter = asUserWithScreenPermissions(refundsRouterBase, SALES_SCREEN_RESOURCES);
const cashReceiptsRouter = asUserWithScreenPermissions(cashReceiptsRouterBase, SALES_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-10T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.refunds);
  await db.delete(schema.paymentReceipts);
  await db.delete(schema.cashReceipts);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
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

async function call(router: typeof refundsRouter, path: string, method = "GET", body?: unknown) {
  const ctx = createExecutionContext();
  const res = await router.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("返金の応答が shared の定義に合う(検査フラグ on)", () => {
  it("一覧・登録・削除の応答は、それぞれの shared の定義に合う", async () => {
    // 元の単体入金(承認済み・未紐づけ)を作る
    const receipt = await call(cashReceiptsRouter, "/register", "POST", {
      partnerId: "P-1",
      receiptDate: "2026-09-10",
      amount: 5000,
      method: "BANK_TRANSFER",
      memo: "手入力の入金",
    });
    expect(receipt.status).toBe(200);
    const receiptId = ((await receipt.json()) as { id: string }).id;

    const empty = await call(refundsRouter, "/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(refundListResponseSchema, await empty.json()).success).toBe(true);

    const reg = await call(refundsRouter, "/register", "POST", {
      sourceType: "CASH_RECEIPT",
      sourceId: receiptId,
      refundDate: "2026-09-11",
      amount: 1000,
      method: "CASH",
      memo: null,
    });
    expect(reg.status).toBe(200);
    const regBody = await reg.json();
    expect(v.safeParse(registerRefundResponseSchema, regBody).success).toBe(true);
    const refundId = (regBody as { id: string }).id;

    const list = await call(refundsRouter, "/");
    expect(list.status).toBe(200);
    const listBody = await list.json();
    expect(v.safeParse(refundListResponseSchema, listBody).success).toBe(true);
    expect(listBody).toHaveLength(1);

    const del = await call(refundsRouter, `/${refundId}`, "DELETE");
    expect(del.status).toBe(200);
    expect(v.safeParse(deleteRefundResponseSchema, await del.json()).success).toBe(true);
  });
});
