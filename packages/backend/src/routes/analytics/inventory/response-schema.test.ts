import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { analyticsInventoryRouter as analyticsInventoryRouterBase } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import {
  analyticsAbcResponseSchema,
  analyticsBacklogResponseSchema,
  analyticsPurchaseBacklogResponseSchema,
  analyticsStockResponseSchema,
} from "shared/analytics/inventory";

// 注残・在庫・ABC分析の応答が、shared の定義(valibot)に合うことを確かめる(検査フラグ on)
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
const router = asUserWithScreenPermissions(analyticsInventoryRouterBase, ["analytics_inventory"]);

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };
const jst = (ymd: string) => new Date(`${ymd}T00:00:00+09:00`);

async function request(path: string) {
  const ctx = createExecutionContext();
  const res = await router.request(path, undefined, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

beforeEach(async () => {
  await db.delete(schema.itemReceiptItems);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.itemShipmentItems);
  await db.delete(schema.itemShipmentHeaders);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrderItemReservations);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.stockTransactions);
  await db.delete(schema.warehouseStockReservations);
  await db.delete(schema.itemStockReservations);
  await db.delete(schema.stocks);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.partners);
  await db.delete(schema.accounts);
  await db.delete(schema.units);

  await db.insert(schema.units).values({ code: "PCS", name: "個", status: "active", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "在庫", status: "active", ...audit });
  await db.insert(schema.partners).values({ id: "P-1", name: "得意先A", ...audit });
  await db.insert(schema.items).values([
    { id: "ITEM-A", name: "品目A", baseUnitCode: "PCS", isSales: true, ...audit },
    { id: "ITEM-B", name: "品目B", baseUnitCode: "PCS", isSales: true, ...audit },
  ]);
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...audit });
  await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "A-1", ...audit });

  // 受注残: 部分出荷の明細 1件 + 引当の記録
  await db.insert(schema.salesOrders).values({
    id: "SO-1",
    partnerId: "P-1",
    orderDate: jst("2026-11-10"),
    status: "APPROVED",
    totalAmount: 0,
    taxAmount: 0,
    ...audit,
  });
  await db.insert(schema.salesOrderItems).values({
    id: "SOI-1",
    salesOrderId: "SO-1",
    itemId: "ITEM-A",
    itemName: "品目A",
    quantity: 10,
    unitPrice: 100,
    amount: 1000,
    deliveryDate: "2026-11-20",
    ...audit,
  });
  await db.insert(schema.salesOrderItemReservations).values({
    id: "SOR-1",
    salesOrderItemId: "SOI-1",
    warehouseId: "WH1",
    reservedQuantity: 2,
    createdAt: now,
    updatedAt: now,
  });

  // 在庫: 良品 10・引当 4。動きは100日前
  await db.insert(schema.stocks).values({
    id: "ST-1",
    itemId: "ITEM-A",
    warehouseId: "WH1",
    locationId: "LOC1",
    accountCode: "ACC1",
    qualityStatus: "NORMAL",
    quantity: 10,
    updatedAt: now,
  });
  await db.insert(schema.warehouseStockReservations).values({ itemId: "ITEM-A", warehouseId: "WH1", reservedQuantity: 4, updatedAt: now });
  await db.insert(schema.stockTransactions).values({
    id: "TX-1",
    itemId: "ITEM-A",
    warehouseId: "WH1",
    locationId: "LOC1",
    quantity: 10,
    type: "RECEIPT",
    createdBy: "EMP001",
    createdAt: new Date(Date.now() - 100 * 86400000),
  });
  // 品目Bは在庫の行だけ(数量0・動いた履歴なし)
  await db.insert(schema.stocks).values({
    id: "ST-2",
    itemId: "ITEM-B",
    warehouseId: "WH1",
    locationId: "LOC1",
    accountCode: "ACC1",
    qualityStatus: "NORMAL",
    quantity: 0,
    updatedAt: now,
  });

  // 仕入: 承認済みの仕入(品目A 4個・400円。単価 100円)
  await db.insert(schema.purchaseRecognitions).values({
    id: "PR-1",
    partnerId: "P-1",
    recognitionDate: jst("2026-11-01"),
    status: "APPROVED",
    documentType: "PURCHASE",
    totalAmount: 400,
    taxAmount: 0,
    ...audit,
  });
  await db.insert(schema.purchaseRecognitionItems).values({
    id: "PRI-1",
    purchaseRecognitionId: "PR-1",
    itemId: "ITEM-A",
    itemName: "品目A",
    quantity: 4,
    unitPrice: 100,
    amount: 400,
  });

  // 売上: 承認済みの売上(品目A 1,000円)・品目Bは別の売上
  await db.insert(schema.salesInvoices).values([
    { id: "INV-1", partnerId: "P-1", invoiceDate: jst("2026-11-15"), status: "APPROVED", documentType: "SALE", totalAmount: 0, taxAmount: 0, ...audit },
  ]);
  await db.insert(schema.salesInvoiceItems).values([
    { id: "SII-1", salesInvoiceId: "INV-1", itemId: "ITEM-A", itemName: "品目A", quantity: 10, unitPrice: 100, amount: 1000 },
  ]);
});

describe("注残・在庫・ABC分析の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET /backlog の応答は analyticsBacklogResponseSchema に合う", async () => {
    const res = await request("/backlog");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(analyticsBacklogResponseSchema, body).success).toBe(true);
  });

  it("GET /stock の応答は analyticsStockResponseSchema に合う(動いた日の無い品目を含む・最終仕入原価法)", async () => {
    const res = await request("/stock");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rows).toHaveLength(2);
    expect(body.valuation).toBe("lastPurchase");
    expect(body.from).toBeNull();
    expect(v.safeParse(analyticsStockResponseSchema, body).success).toBe(true);
  });

  it("GET /stock?valuation=totalAverage の応答は analyticsStockResponseSchema に合う(単価不明の品目を含む)", async () => {
    const res = await request("/stock?valuation=totalAverage&from=2026-11-01&to=2026-11-30");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ valuation: "totalAverage", from: "2026-11-01", to: "2026-11-30", totalStockValue: 1000, unknownCostCount: 0 });
    expect(v.safeParse(analyticsStockResponseSchema, body).success).toBe(true);
  });

  it("GET /abc の応答は analyticsAbcResponseSchema に合う", async () => {
    const res = await request("/abc?from=2026-11-01&to=2026-11-30");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rows).toHaveLength(1);
    expect(v.safeParse(analyticsAbcResponseSchema, body).success).toBe(true);
  });

  it("GET /purchase-backlog の応答は analyticsPurchaseBacklogResponseSchema に合う(納期超過の印を含む)", async () => {
    await db.insert(schema.partners).values({ id: "S-1", name: "仕入先X", ...audit });
    await db.insert(schema.orders).values({ id: "PO-1", partnerId: "S-1", orderDate: jst("2026-11-10"), status: "APPROVED", totalAmount: 0, taxAmount: 0, ...audit });
    await db.insert(schema.orderItems).values({
      id: "POI-1",
      orderId: "PO-1",
      itemId: "ITEM-A",
      itemName: "品目A",
      quantity: 10,
      unitPrice: 100,
      answeredDeliveryDate: "2000-01-01",
    });
    const res = await request("/purchase-backlog");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ remainingQuantity: 10, overdue: true });
    expect(v.safeParse(analyticsPurchaseBacklogResponseSchema, body).success).toBe(true);
  });

  it("GET /abc?basis=purchases の応答は analyticsAbcResponseSchema に合う(仕入を基準)", async () => {
    const res = await request("/abc?from=2026-11-01&to=2026-11-30&basis=purchases");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.basis).toBe("purchases");
    expect(v.safeParse(analyticsAbcResponseSchema, body).success).toBe(true);
  });
});
