import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { cashReceiptsRouter as cashReceiptsRouterBase } from "./index";
import {
  cashReceiptListResponseSchema,
  cashReceiptRecordSchema,
  registerCashReceiptResponseSchema,
  deleteCashReceiptResponseSchema,
} from "shared/sales/cash-receipts";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 単体入金の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// (link・unlink の応答は、消込の結果をそのまま返すため shared の定義を付けていない)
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

async function call(path: string, method = "GET", body?: unknown) {
  const ctx = createExecutionContext();
  const res = await cashReceiptsRouter.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("単体入金の応答が shared の定義に合う(検査フラグ on)", () => {
  it("一覧・詳細・登録・削除の応答は、それぞれの shared の定義に合う", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(cashReceiptListResponseSchema, await empty.json()).success).toBe(true);

    const reg = await call("/register", "POST", {
      partnerId: "P-1",
      receiptDate: "2026-09-10",
      amount: 5000,
      method: "BANK_TRANSFER",
      memo: null,
    });
    expect(reg.status).toBe(200);
    const regBody = await reg.json();
    expect(v.safeParse(registerCashReceiptResponseSchema, regBody).success).toBe(true);
    const id = (regBody as { id: string }).id;

    const list = await call("/");
    expect(list.status).toBe(200);
    const listBody = await list.json();
    expect(v.safeParse(cashReceiptListResponseSchema, listBody).success).toBe(true);
    expect(listBody).toHaveLength(1);

    const detail = await call(`/${id}`);
    expect(detail.status).toBe(200);
    expect(v.safeParse(cashReceiptRecordSchema, await detail.json()).success).toBe(true);

    const del = await call(`/${id}`, "DELETE");
    expect(del.status).toBe(200);
    expect(v.safeParse(deleteCashReceiptResponseSchema, await del.json()).success).toBe(true);
  });
});
