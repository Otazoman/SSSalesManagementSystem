import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import {
  temporaryHoldingMoveToStockResponseSchema,
  temporaryHoldingRemoveResponseSchema,
} from "shared/inventory/temporary-holdings";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { temporaryHoldingsRouter as temporaryHoldingsRouterBase } from "./index";
import {
  temporaryHoldingDetailResponseSchema,
  temporaryHoldingListResponseSchema,
  temporaryHoldingMovementResponseSchema,
  temporaryHoldingReceiveResponseSchema,
} from "shared/inventory/temporary-holdings";
import { grantScreenPermissionsToRole, INVENTORY_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 一時保管の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// 承認フローが無い時(すぐ確定)の応答を見る。承認待ちの応答・在庫へ移す・削除は、このファイルでは見ていない。
const temporaryHoldingsRouter = temporaryHoldingsRouterBase;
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
  await db.delete(schema.temporaryHoldingMovements);
  await db.delete(schema.temporaryHoldings);
  await db.delete(schema.stockTransactions);
  await db.delete(schema.itemReceiptItems);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.stocks);
  await db.delete(schema.locations);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.warehouses);
  await db.delete(schema.users);
  await db.insert(schema.users).values({ id: "user-1", employeeNumber: "user-1", email: "user-1@example.com", name: "user-1", isActive: true, createdAt: now, updatedAt: now });
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...audit });
});

describe("一時保管の応答が shared の定義に合う(検査フラグ on)", () => {
  it("受入・一覧・詳細・払出・調整の応答は、それぞれの shared の定義に合う", async () => {
    const recv = await call("/receive", "POST", {
      category: "OWN",
      itemName: "仮置きの部材",
      quantity: 10,
      unitName: "個",
      warehouseId: "WH1",
      receivedDate: "2026-11-15",
    });
    expect(recv.status).toBe(200);
    const recvBody = await recv.json();
    expect(v.safeParse(temporaryHoldingReceiveResponseSchema, recvBody).success).toBe(true);
    const id = (recvBody as { id: string }).id;

    const list = await call("/");
    expect(list.status).toBe(200);
    expect(v.safeParse(temporaryHoldingListResponseSchema, await list.json()).success).toBe(true);

    const detail = await call(`/${id}`);
    expect(detail.status).toBe(200);
    expect(v.safeParse(temporaryHoldingDetailResponseSchema, await detail.json()).success).toBe(true);

    const release = await call(`/${id}/release`, "POST", { quantity: 4, movementDate: "2026-11-16" });
    expect(release.status).toBe(200);
    expect(v.safeParse(temporaryHoldingMovementResponseSchema, await release.json()).success).toBe(true);

    const adjust = await call(`/${id}/adjust`, "POST", { quantity: -1, movementDate: "2026-11-16", memo: "破損" });
    expect(adjust.status).toBe(200);
    expect(v.safeParse(temporaryHoldingMovementResponseSchema, await adjust.json()).success).toBe(true);
  });
});

// 在庫へ移す(move-to-stock)・削除(DELETE /:id)の応答(検査フラグ on)
describe("一時保管の在庫へ移す・削除の応答が shared の定義に合う(検査フラグ on)", () => {
  async function seedMaster() {
    await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
    await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", ...audit });
    await db.insert(schema.items).values({ id: "ITEM1", name: "移す品目", baseUnitCode: "PCS", accountCode: "ACC1", ...audit });
    await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "A-1", ...audit });
  }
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
    return (await recv.json()) as { id: string };
  }

  it("在庫へ移す(自社品・保管中)の応答は temporaryHoldingMoveToStockResponseSchema に合う(pending は false)", async () => {
    await seedMaster();
    const { id } = await receiveOwn(10);
    const res = await call(`/${id}/move-to-stock`, "POST", { itemId: "ITEM1", locationId: "LOC1", receivedDate: "2026-11-16" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(temporaryHoldingMoveToStockResponseSchema, body).success).toBe(true);
    expect((body as { pending: boolean }).pending).toBe(false);
  });

  it("在庫へ移す: 預り品は 400 を返す(成功の形は検査しない)", async () => {
    await seedMaster();
    await db.insert(schema.partners).values({ id: "P-TH-CUSTODY", name: "預け主", ...audit });
    const recv = await call("/receive", "POST", {
      category: "CUSTODY",
      partnerId: "P-TH-CUSTODY",
      itemName: "預かり品",
      quantity: 5,
      unitName: "個",
      warehouseId: "WH1",
      receivedDate: "2026-11-15",
    });
    const { id } = (await recv.json()) as { id: string };
    const res = await call(`/${id}/move-to-stock`, "POST", { itemId: "ITEM1", locationId: "LOC1", receivedDate: "2026-11-16" });
    expect(res.status).toBe(400);
  });

  it("DELETE /:id(確定した動きの無い行)の応答は temporaryHoldingRemoveResponseSchema に合う", async () => {
    // 確定した受入・払出が無い行(承認で差し戻された受入だけの行に当たる)を直接作る
    await db.insert(schema.temporaryHoldings).values({
      id: "TH-EMPTY",
      category: "OWN",
      itemName: "動きの無い行",
      quantity: 0,
      unitName: "個",
      warehouseId: "WH1",
      receivedDate: now,
      status: "HOLDING",
      ...audit,
    });
    const res = await call("/TH-EMPTY", "DELETE");
    expect(res.status).toBe(200);
    expect(v.safeParse(temporaryHoldingRemoveResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id: 確定した払出がある行は 400 を返す(成功の形は検査しない)", async () => {
    const { id } = await receiveOwn(6);
    const release = await call(`/${id}/release`, "POST", { quantity: 2, movementDate: "2026-11-16" });
    expect(release.status).toBe(200);
    const res = await call(`/${id}`, "DELETE");
    expect(res.status).toBe(400);
  });
});
