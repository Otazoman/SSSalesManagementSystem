// BUG-164: 直送の発注の明細が100行を超える場合の「直送完了」(承認機能が無効の時)。
// 明細120行で、入庫・出庫が全行できて受注の出荷状況が更新されること、再実行は残数量の判定で止まることを確かめる。
import { it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { purchaseOrdersRouter } from "./index";
import { grantScreenPermissionsToRole, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "system", createdAt: now, updatedBy: "system", updatedAt: now };
const N = 120;

async function buyerCookie(): Promise<string> {
  await grantScreenPermissionsToRole("user", PURCHASE_SCREEN_RESOURCES);
  const token = await signSessionToken(
    { userId: "buyer-1", employeeNumber: "buyer-1", name: "テスト", role: "user", deptName: "部署", companyName: "会社", isAuditEnabled: true },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

async function completion(payload: unknown) {
  const ctx = createExecutionContext();
  const res = await purchaseOrdersRouter.request(
    "/PO-1/direct-shipment-completion",
    { method: "POST", headers: { Cookie: await buyerCookie(), "Content-Type": "application/json" }, body: JSON.stringify(payload) },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

const ids = Array.from({ length: N }, (_, i) => i + 1);

beforeEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  for (const t of [
    schema.stockTransactions, schema.stocks, schema.itemShipmentItems, schema.itemShipmentHeaders,
    schema.itemReceiptItems, schema.itemReceiptHeaders, schema.salesOrderItemReservations,
    schema.warehouseStockReservations, schema.orderItems, schema.orders, schema.salesOrderHistoryLogs,
    schema.salesOrderItems, schema.salesOrders, schema.workflowLogs, schema.masterApprovalRequests,
    schema.approvalFlowSteps, schema.approvalFlows, schema.userRoles, schema.roles, schema.locations,
    schema.warehouses, schema.items, schema.accounts, schema.units, schema.partners, schema.users,
  ] as const) {
    await db.delete(t);
  }
  await db.insert(schema.users).values({ id: "buyer-1", employeeNumber: "buyer-1", email: "b@example.com", name: "buyer-1", isActive: true, createdAt: now, updatedAt: now });
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "商品", ...audit });
  await db.insert(schema.items).values({ id: "ITEM1", name: "テスト品目", baseUnitCode: "PCS", accountCode: "ACC1", ...audit });
  await db.insert(schema.partners).values({ id: "CUST-1", name: "得意先", creditLimit: 0, ...audit });
  await db.insert(schema.partners).values({ id: "SUP-1", name: "仕入先", creditLimit: 0, ...audit });
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...audit });

  await db.insert(schema.salesOrders).values({ id: "SO-1", partnerId: "CUST-1", orderDate: now, status: "APPROVED", ...audit });
  await db.batch(
    ids.map((i) =>
      db.insert(schema.salesOrderItems).values({ id: `SOI-${i}`, salesOrderId: "SO-1", itemId: "ITEM1", inputType: "MASTER", quantity: 1, unitPrice: 100, amount: 100, sortOrder: i, backorderedQuantity: 0 }),
    ) as never,
  );
  await db.insert(schema.orders).values({
    id: "PO-1", title: "直送の発注", partnerId: "SUP-1", orderDate: now, status: "APPROVED",
    isDirectShipment: true, directSalesOrderId: "SO-1", totalAmount: 0, taxAmount: 0, ...audit,
  });
  await db.batch(
    ids.map((i) =>
      db.insert(schema.orderItems).values({ id: `POI-${i}`, orderId: "PO-1", itemId: "ITEM1", itemName: "テスト品目", inputType: "MASTER", quantity: 1, unitPrice: 80, sortOrder: i, salesOrderItemId: `SOI-${i}` }) as never,
    ),
  );
});

it(`明細${N}行の直送完了: 入庫・出庫が全行でき、受注の出荷状況が更新される。再実行は残数量の判定で止まる`, async () => {
  const items = ids.map((i) => ({ orderItemId: `POI-${i}`, quantity: 1 }));
  const res = await completion({ completedDate: "2026-12-10", items });
  expect(res.status).toBe(200);

  const receipts = await db.select().from(schema.itemReceiptHeaders).where(eq(schema.itemReceiptHeaders.orderId, "PO-1"));
  expect(receipts).toHaveLength(1);
  expect(receipts[0].status).toBe("APPROVED");
  const receiptItems = await db.select().from(schema.itemReceiptItems).where(eq(schema.itemReceiptItems.receiptHeaderId, receipts[0].id));
  expect(receiptItems).toHaveLength(N);

  const shipments = await db.select().from(schema.itemShipmentHeaders).where(eq(schema.itemShipmentHeaders.salesOrderId, "SO-1"));
  expect(shipments).toHaveLength(1);
  expect(shipments[0]).toMatchObject({ status: "APPROVED", directReceiptHeaderId: receipts[0].id });
  const shipmentItems = await db.select().from(schema.itemShipmentItems).where(eq(schema.itemShipmentItems.shipmentHeaderId, shipments[0].id));
  expect(shipmentItems).toHaveLength(N);

  const [salesOrder] = await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, "SO-1"));
  expect(salesOrder.shipmentStatus).toBe("SHIPPED");

  const retry = await completion({ completedDate: "2026-12-10", items });
  expect(retry.status).toBe(400);
  expect((await db.select().from(schema.itemReceiptHeaders).where(eq(schema.itemReceiptHeaders.orderId, "PO-1"))).length).toBe(1);
});
