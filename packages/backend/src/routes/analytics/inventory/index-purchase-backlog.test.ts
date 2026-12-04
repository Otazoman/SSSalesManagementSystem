import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { todayJst } from "shared/date/jst-date";
import * as schema from "../../../db/schema";
import { analyticsInventoryRouter as analyticsInventoryRouterBase } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { audit, jst, now, resetPurchaseFixtures, ymdOffset } from "./inventory-purchase.test-fixtures";

// 発注残(GET /purchase-backlog)
const db = drizzle(env.DB, { schema });
const router = asUserWithScreenPermissions(analyticsInventoryRouterBase, ["analytics_inventory"]);

async function getJson(path: string) {
  const ctx = createExecutionContext();
  const res = await router.request(path, undefined, env, ctx);
  await waitOnExecutionContext(ctx);
  return { res, body: (await res.json()) as any };
}

beforeEach(() => resetPurchaseFixtures(db));

const order = (id: string, partnerId: string, orderDate: string, status = "APPROVED") => ({
  id,
  partnerId,
  orderDate: jst(orderDate),
  status,
  totalAmount: 0,
  taxAmount: 0,
  ...audit,
});

const orderLine = (
  id: string,
  orderId: string,
  itemId: string | null,
  quantity: number,
  extra: { answeredDeliveryDate?: string; requestedDeliveryDate?: string; sortOrder?: number } = {},
) => ({
  id,
  orderId,
  itemId,
  itemName: itemId ?? "直接入力",
  quantity,
  unitPrice: 100,
  sortOrder: extra.sortOrder ?? 1,
  answeredDeliveryDate: extra.answeredDeliveryDate ?? null,
  requestedDeliveryDate: extra.requestedDeliveryDate ?? null,
});

// 入荷の実績(入荷の伝票の状態で承認済みかを決める)
const receipt = (id: string, orderItemId: string, itemId: string, receivedQuantity: number, status = "APPROVED") => ({
  header: {
    id: `${id}-H`,
    receivedDate: jst("2026-11-20"),
    status,
    createdBy: "EMP001",
    createdAt: now,
  },
  item: {
    id: `${id}-I`,
    receiptHeaderId: `${id}-H`,
    orderItemId,
    itemId,
    warehouseId: "WH1",
    locationId: "LOC1",
    receivedQuantity,
    accountCode: "ACC1",
  },
});

async function insertReceipts(...entries: ReturnType<typeof receipt>[]) {
  await db.insert(schema.itemReceiptHeaders).values(entries.map((e) => e.header));
  await db.insert(schema.itemReceiptItems).values(entries.map((e) => e.item));
}

async function seedPurchaseBacklog() {
  await db.insert(schema.orders).values([
    order("PO-1", "S-1", "2026-11-10"),
    order("PO-2", "S-2", "2026-12-01"),
    order("PO-DRAFT", "S-1", "2026-11-10", "DRAFT"),
  ]);
  await db.insert(schema.orderItems).values([
    // 一部入荷: 10 のうち承認済みの入荷 4 → 残 6
    orderLine("POI-1", "PO-1", "ITEM-A", 10, { answeredDeliveryDate: "2000-01-01", sortOrder: 1 }),
    // 全部入荷 → 除外
    orderLine("POI-2", "PO-1", "ITEM-B", 5, { sortOrder: 2 }),
    // サービス品目 → 除外
    orderLine("POI-3", "PO-1", "ITEM-SVC", 2, { sortOrder: 3 }),
    // 品目マスタに無い明細(item_id が NULL) → 除外
    orderLine("POI-4", "PO-1", null, 3, { sortOrder: 4 }),
    // 発注が下書き → 除外
    orderLine("POI-5", "PO-DRAFT", "ITEM-A", 7),
    // 2件目の発注(仕入先Y・発注日 2026-12-01)。未入荷
    orderLine("POI-6", "PO-2", "ITEM-P", 2, { requestedDeliveryDate: "2999-12-31", sortOrder: 1 }),
  ]);
  await insertReceipts(
    // 承認済みの入荷 4(POI-1)と 5(POI-2 の全部)
    receipt("R-1", "POI-1", "ITEM-A", 4),
    receipt("R-2", "POI-2", "ITEM-B", 5),
    // 未承認の入荷は数えない(POI-1)
    receipt("R-3", "POI-1", "ITEM-A", 3, "UNAPPROVED"),
  );
  // 仕入計上は入荷ではないため、残数量を減らさない(POI-6)
  await db.insert(schema.purchaseRecognitions).values({
    id: "PR-ORDER",
    partnerId: "S-2",
    orderId: "PO-2",
    recognitionDate: jst("2026-12-02"),
    status: "APPROVED",
    documentType: "PURCHASE",
    totalAmount: 0,
    taxAmount: 0,
    ...audit,
  });
  await db.insert(schema.purchaseRecognitionItems).values({
    id: "PRI-ORDER",
    purchaseRecognitionId: "PR-ORDER",
    sourceOrderItemId: "POI-6",
    itemId: "ITEM-P",
    itemName: "品目P",
    quantity: 2,
    unitPrice: 100,
    amount: 200,
    sortOrder: 1,
  });
}

describe("GET /purchase-backlog(発注残)", () => {
  it("一部入荷の明細は残数量だけ残り、全部入荷・サービス・品目なし・下書きの発注は除く。仕入計上は入荷に数えない", async () => {
    await seedPurchaseBacklog();
    const { res, body } = await getJson("/purchase-backlog");
    expect(res.status).toBe(200);
    const ids = body.map((r: any) => r.orderItemId).sort();
    // POI-1(残6)と POI-6(残2)だけ
    expect(ids).toEqual(["POI-1", "POI-6"]);

    const partial = body.find((r: any) => r.orderItemId === "POI-1");
    expect(partial).toMatchObject({
      purchaseOrderId: "PO-1",
      partnerId: "S-1",
      partnerName: "仕入先X",
      itemId: "ITEM-A",
      quantity: 10,
      receivedQuantity: 4,
      remainingQuantity: 6,
      deliveryDate: "2000-01-01",
      overdue: true,
    });
    expect(body.find((r: any) => r.orderItemId === "POI-6")).toMatchObject({
      receivedQuantity: 0,
      remainingQuantity: 2,
    });
  });

  it("納期は回答納期を優先し、無ければ希望納期。どちらも無ければ null(納期超過にはしない)", async () => {
    await db.insert(schema.orders).values(order("PO-N", "S-1", "2026-11-10"));
    await db.insert(schema.orderItems).values([
      orderLine("POI-ANS", "PO-N", "ITEM-A", 1, { answeredDeliveryDate: "2999-01-01", requestedDeliveryDate: "2000-01-01", sortOrder: 1 }),
      orderLine("POI-REQ", "PO-N", "ITEM-B", 1, { requestedDeliveryDate: "2000-01-01", sortOrder: 2 }),
      orderLine("POI-NONE", "PO-N", "ITEM-P", 1, { sortOrder: 3 }),
    ]);
    const { body } = await getJson("/purchase-backlog");
    expect(body.find((r: any) => r.orderItemId === "POI-ANS")).toMatchObject({ deliveryDate: "2999-01-01", overdue: false });
    expect(body.find((r: any) => r.orderItemId === "POI-REQ")).toMatchObject({ deliveryDate: "2000-01-01", overdue: true });
    expect(body.find((r: any) => r.orderItemId === "POI-NONE")).toMatchObject({ deliveryDate: null, overdue: false });
  });

  it("納期超過は日本時間の今日を基準にする(今日の納期は超過ではなく、昨日の納期は超過)", async () => {
    const today = todayJst();
    const yesterday = ymdOffset(today, -1);
    await db.insert(schema.orders).values(order("PO-T", "S-1", "2026-11-10"));
    await db.insert(schema.orderItems).values([
      orderLine("POI-TODAY", "PO-T", "ITEM-A", 1, { answeredDeliveryDate: today, sortOrder: 1 }),
      orderLine("POI-YESTERDAY", "PO-T", "ITEM-B", 1, { answeredDeliveryDate: yesterday, sortOrder: 2 }),
    ]);
    const { body } = await getJson("/purchase-backlog");
    expect(body.find((r: any) => r.orderItemId === "POI-TODAY").overdue).toBe(false);
    expect(body.find((r: any) => r.orderItemId === "POI-YESTERDAY").overdue).toBe(true);
  });

  it("絞り込み: 仕入先・品目・発注日の期間(終わりの日を含む)", async () => {
    await seedPurchaseBacklog();
    const byPartner = await getJson("/purchase-backlog?partnerId=S-2");
    expect(byPartner.body.map((r: any) => r.orderItemId)).toEqual(["POI-6"]);

    const byItem = await getJson("/purchase-backlog?itemId=ITEM-A");
    expect(byItem.body.map((r: any) => r.orderItemId)).toEqual(["POI-1"]);

    const byDate = await getJson("/purchase-backlog?orderDateFrom=2026-11-10&orderDateTo=2026-11-10");
    expect(byDate.body.map((r: any) => r.orderItemId)).toEqual(["POI-1"]);

    const outside = await getJson("/purchase-backlog?orderDateFrom=2026-12-02");
    expect(outside.body).toEqual([]);
  });

  it("納期超過のみ: 納期が今日より前の明細だけ。false は絞らない", async () => {
    await seedPurchaseBacklog();
    const overdue = await getJson("/purchase-backlog?overdueOnly=true");
    expect(overdue.body.map((r: any) => r.orderItemId)).toEqual(["POI-1"]);

    const all = await getJson("/purchase-backlog?overdueOnly=false");
    expect(all.body.map((r: any) => r.orderItemId).sort()).toEqual(["POI-1", "POI-6"]);
  });

  it("発注日の期間の終わりが始めより前、または納期超過のみの値が不正なら 400", async () => {
    expect((await getJson("/purchase-backlog?orderDateFrom=2026-12-02&orderDateTo=2026-12-01")).res.status).toBe(400);
    expect((await getJson("/purchase-backlog?overdueOnly=yes")).res.status).toBe(400);
  });
});
