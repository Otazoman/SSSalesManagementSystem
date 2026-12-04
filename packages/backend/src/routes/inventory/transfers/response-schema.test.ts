import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { stockTransfersRouter } from "./index";
import { syncWarehousePartner } from "../../../platform/partners/warehouse-partner";
import {
  stockTransferCloseResponseSchema,
  stockTransferCreateResponseSchema,
  stockTransferDetailResponseSchema,
  stockTransferInTransitResponseSchema,
  stockTransferListResponseSchema,
  stockTransferReceiveResponseSchema,
} from "shared/inventory/transfers";
import { grantScreenPermissionsToRole, INVENTORY_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 倉庫間移動の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// 承認フローが無い時(すぐ確定)の、自社倉庫どうしの移動だけを見る(外部倉庫の指示は見ていない)。

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "user-1", createdAt: now, updatedBy: "user-1", updatedAt: now };
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

async function cookieOf(userId: string): Promise<string> {
  await grantScreenPermissionsToRole("user", INVENTORY_SCREEN_RESOURCES);
  const token = await signSessionToken(
    { userId, employeeNumber: userId, name: "テスト", role: "user", deptName: "部署", companyName: "会社", isAuditEnabled: true },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

async function call(router: Hono<any>, path: string, init: RequestInit = {}, userId = "user-1") {
  const ctx = createExecutionContext();
  const headers: Record<string, string> = { Cookie: await cookieOf(userId) };
  if (typeof init.body === "string") headers["Content-Type"] = "application/json";
  const res = await router.request(path, { ...init, headers }, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
const post = (router: Hono<any>, path: string, body: unknown) => call(router, path, { method: "POST", body: JSON.stringify(body) });

beforeEach(async () => {
  for (const t of [
    schema.stockTransferItems, schema.stockTransfers, schema.stockTransactions, schema.stocks,
    schema.itemReceiptItems, schema.itemReceiptHeaders, schema.itemShipmentItems, schema.itemShipmentHeaders,
    schema.itemReceiptInstructionItems, schema.itemReceiptInstructions, schema.itemShipmentInstructionItems, schema.itemShipmentInstructions,
    schema.masterApprovalContexts, schema.masterApprovalRequests, schema.workflowLogs, schema.approvalFlowSteps, schema.approvalFlows,
    schema.userRoles, schema.roles, schema.locations, schema.partnerContacts, schema.partners, schema.warehouses, schema.items,
    schema.accounts, schema.units, schema.users,
  ]) {
    await db.delete(t);
  }
  await env.COMPANY_SETTINGS.delete("config");
  for (const id of ["user-1", "approver-1"]) {
    await db.insert(schema.users).values({ id, employeeNumber: id, email: `${id}@example.com`, name: id, isActive: true, createdAt: now, updatedAt: now });
  }
  await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
  await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "商品", ...audit });
  await db.insert(schema.items).values({ id: "ITEM1", name: "移動する品目", baseUnitCode: "PCS", accountCode: "ACC1", ...audit });
  await db.insert(schema.warehouses).values([
    { id: "WH-A", name: "本社倉庫", warehouseType: "INTERNAL", status: "active", ...audit },
    { id: "WH-B", name: "第二倉庫", warehouseType: "INTERNAL", status: "active", ...audit },
    { id: "WH-X", name: "外部倉庫", warehouseType: "EXTERNAL", status: "active", ...audit },
  ]);
  await db.insert(schema.locations).values([
    { id: "LOC-A", warehouseId: "WH-A", name: "A-1", ...audit },
    { id: "LOC-B", warehouseId: "WH-B", name: "B-1", ...audit },
    { id: "LOC-X", warehouseId: "WH-X", name: "X-1", ...audit },
  ]);
  await db.insert(schema.stocks).values([
    { id: "ST-A", itemId: "ITEM1", warehouseId: "WH-A", locationId: "LOC-A", lotNumber: "NONE", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 30, updatedAt: now },
    { id: "ST-X", itemId: "ITEM1", warehouseId: "WH-X", locationId: "LOC-X", lotNumber: "NONE", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 30, updatedAt: now },
  ]);
  for (const id of ["WH-A", "WH-B", "WH-X"]) await syncWarehousePartner(db, id, "user-1", now);
});

describe("倉庫間移動の応答が shared の定義に合う(検査フラグ on)", () => {
  it("作成・一覧・輸送中・詳細・入庫・差異で完了の応答は、それぞれの shared の定義に合う", async () => {
    const create = await post(stockTransfersRouter, "/register", {
      sourceWarehouseId: "WH-A",
      destinationWarehouseId: "WH-B",
      shippedDate: "2026-11-15",
      items: [{ itemId: "ITEM1", locationId: "LOC-A", quantity: 10 }],
    });
    expect(create.status).toBe(200);
    const createBody = await create.json();
    expect(v.safeParse(stockTransferCreateResponseSchema, createBody).success).toBe(true);
    const id = (createBody as { id: string }).id;

    const list = await call(stockTransfersRouter, "/");
    expect(list.status).toBe(200);
    expect(v.safeParse(stockTransferListResponseSchema, await list.json()).success).toBe(true);

    const inTransit = await call(stockTransfersRouter, "/in-transit");
    expect(inTransit.status).toBe(200);
    expect(v.safeParse(stockTransferInTransitResponseSchema, await inTransit.json()).success).toBe(true);

    const detail = await call(stockTransfersRouter, `/${id}`);
    expect(detail.status).toBe(200);
    const detailBody = await detail.json();
    expect(v.safeParse(stockTransferDetailResponseSchema, detailBody).success).toBe(true);
    const transferItemId = (detailBody as { items: Array<{ id: string }> }).items[0].id;

    const receive = await post(stockTransfersRouter, `/${id}/receive`, {
      receivedDate: "2026-11-16",
      items: [{ transferItemId, locationId: "LOC-B", quantity: 4 }],
    });
    expect(receive.status).toBe(200);
    expect(v.safeParse(stockTransferReceiveResponseSchema, await receive.json()).success).toBe(true);

    const close = await post(stockTransfersRouter, `/${id}/close`, { reason: "一部が届かなかった" });
    expect(close.status).toBe(200);
    expect(v.safeParse(stockTransferCloseResponseSchema, await close.json()).success).toBe(true);
  });

  it("全数を受領した時の入庫の応答は stockTransferReceiveResponseSchema に合う(差異の無い完了)", async () => {
    const create = await post(stockTransfersRouter, "/register", {
      sourceWarehouseId: "WH-A",
      destinationWarehouseId: "WH-B",
      shippedDate: "2026-11-15",
      items: [{ itemId: "ITEM1", locationId: "LOC-A", quantity: 6 }],
    });
    expect(create.status).toBe(200);
    const id = ((await create.json()) as { id: string }).id;
    const detail = await call(stockTransfersRouter, `/${id}`);
    const transferItemId = ((await detail.json()) as { items: Array<{ id: string }> }).items[0].id;

    const receive = await post(stockTransfersRouter, `/${id}/receive`, {
      receivedDate: "2026-11-16",
      items: [{ transferItemId, locationId: "LOC-B", quantity: 6 }],
    });
    expect(receive.status).toBe(200);
    const body = await receive.json();
    expect(v.safeParse(stockTransferReceiveResponseSchema, body).success).toBe(true);
  });
});
