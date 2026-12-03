import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { temporaryHoldingsRouter } from "./index";
import { grantScreenPermissionsToRole, INVENTORY_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import {
  temporaryHoldingMoveToStockResponseSchema,
  temporaryHoldingReceiveResponseSchema,
} from "shared/inventory/temporary-holdings";

// TSK-019 段階D: 承認フローが有効な時の一時保管の応答(承認待ちの受入・在庫へ移す)が shared の定義に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// 承認待ちの間は DELETE が 400 で断られること(PENDING の動きがある行は削除できない)も確かめる。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-11-15T00:00:00Z");
const audit = { createdBy: "user-1", createdAt: now, updatedBy: "user-1", updatedAt: now };

async function cookieOf(userId: string): Promise<string> {
  await grantScreenPermissionsToRole("user", INVENTORY_SCREEN_RESOURCES);
  const token = await signSessionToken(
    { userId, employeeNumber: userId, name: "テスト", role: "user", deptName: "部署", companyName: "会社", isAuditEnabled: true },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

async function call(path: string, method = "GET", body?: unknown) {
  const ctx = createExecutionContext();
  const headers: Record<string, string> = { Cookie: await cookieOf("user-1") };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await temporaryHoldingsRouter.request(
    path,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.delete("config");
  await db.delete(schema.temporaryHoldingMovements);
  await db.delete(schema.temporaryHoldings);
  await db.delete(schema.stockTransactions);
  await db.delete(schema.itemReceiptItems);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.stocks);
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.locations);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.warehouses);
  await db.delete(schema.users);
  await db.insert(schema.users).values({ id: "user-1", employeeNumber: "user-1", email: "user-1@example.com", name: "user-1", isActive: true, createdAt: now, updatedAt: now });
  await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...audit });
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", ...audit });
  await db.insert(schema.items).values({ id: "ITEM1", name: "移す品目", baseUnitCode: "PCS", accountCode: "ACC1", ...audit });
  await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "A-1", ...audit });
});

async function receiveOwn(quantity: number) {
  const recv = await call("/receive", "POST", {
    category: "OWN",
    itemName: "仮置きの部材",
    quantity,
    unitName: "個",
    warehouseId: "WH1",
    receivedDate: "2026-11-15",
  });
  expect(recv.status).toBe(200);
  return (await recv.json()) as { id: string; pending: boolean };
}

describe("一時保管(承認フローが有効な時)の応答と削除の制限", () => {
  it("受入の承認を有効にすると、受入の応答は pending=true で合い、承認待ちの行は DELETE が 400 で断られる", async () => {
    await db.insert(schema.approvalFlows).values({
      id: "flow-th", name: "一時保管", requestType: "inventory_temporary_holdings", minAmount: 0, maxAmount: 999999999, isActive: true,
    });
    await db.insert(schema.approvalFlowSteps).values({ id: "flow-th-1", flowId: "flow-th", stepOrder: 1, approverRoleId: "approver_role" });

    const recv = await call("/receive", "POST", {
      category: "OWN",
      itemName: "仮置きの部材",
      quantity: 3,
      unitName: "個",
      warehouseId: "WH1",
      receivedDate: "2026-11-15",
    });
    expect(recv.status).toBe(200);
    const body = await recv.json();
    expect(v.safeParse(temporaryHoldingReceiveResponseSchema, body).success).toBe(true);
    const { id, pending } = body as { id: string; pending: boolean };
    expect(pending).toBe(true);

    const del = await call(`/${id}`, "DELETE");
    expect(del.status).toBe(400);
    expect(await db.select().from(schema.temporaryHoldings).where(eq(schema.temporaryHoldings.id, id))).toHaveLength(1);
  });

  it("入庫の承認を有効にすると、在庫へ移すの応答は pending=true で合い、承認待ちの間は DELETE が 400 で断られる", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_receiving_approval_enabled: true }));
    await db.insert(schema.approvalFlows).values({
      id: "flow-st", name: "入庫", requestType: "inventory_receiving", minAmount: 0, maxAmount: 999999999, isActive: true,
    });
    await db.insert(schema.approvalFlowSteps).values({ id: "flow-st-1", flowId: "flow-st", stepOrder: 1, approverRoleId: "approver_role" });

    const { id } = await receiveOwn(4);
    const res = await call(`/${id}/move-to-stock`, "POST", { itemId: "ITEM1", locationId: "LOC1", receivedDate: "2026-11-16" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(temporaryHoldingMoveToStockResponseSchema, body).success).toBe(true);
    expect((body as { pending: boolean }).pending).toBe(true);

    const del = await call(`/${id}`, "DELETE");
    expect(del.status).toBe(400);
  });
});
