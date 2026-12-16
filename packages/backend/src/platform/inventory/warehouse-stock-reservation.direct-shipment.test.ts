// BUG-166: 直送の出庫の確定で、受注明細の引当・欠品を外す処理(adjustReservationsForDirectShipment)が、
// 従来の明細ごとの処理(このファイルの legacyAdjust)と同じ結果を書くことを確かめる。
import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "../../db/schema";
import { roundQuantity } from "../quantity/quantity";
import {
  WarehouseStockReservationRepository,
  adjustReservationsForDirectShipment,
} from "./warehouse-stock-reservation.repository";

const db = drizzle(env.DB, { schema });
const now = new Date("2026-12-01T00:00:00Z");
const t1 = new Date("2026-11-01T00:00:00Z");
const t2 = new Date("2026-11-02T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

async function clearDb() {
  await db.delete(schema.salesOrderItemReservations);
  await db.delete(schema.warehouseStockReservations);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.warehouses);
  await db.delete(schema.partners);
}

// 受注明細 OI-1(ITEM-A・backorder 1)、OI-2(ITEM-A・backorder 3)、OI-3(ITEM-B・backorder 0・ledger 無し)
// ledger: OI-1 は WH1 3(t1)・WH2 4(t1・同じ時刻)・WH1 2(t2)、OI-2 は WH2 5(t1)
async function seed() {
  await clearDb();
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", ...audit });
  await db.insert(schema.items).values([
    { id: "ITEM-A", name: "A", baseUnitCode: "PCS", accountCode: "ACC1", ...audit },
    { id: "ITEM-B", name: "B", baseUnitCode: "PCS", accountCode: "ACC1", ...audit },
  ]);
  await db.insert(schema.warehouses).values([
    { id: "WH1", name: "本社倉庫", ...audit },
    { id: "WH2", name: "第2倉庫", ...audit },
  ]);
  await db.insert(schema.partners).values({ id: "P1", name: "取引先", creditLimit: 0, ...audit });
  await db.insert(schema.salesOrders).values({ id: "SO-1", partnerId: "P1", orderDate: now, status: "APPROVED", ...audit });
  await db.insert(schema.salesOrderItems).values([
    { id: "OI-1", salesOrderId: "SO-1", itemId: "ITEM-A", inputType: "MASTER", quantity: 10, unitPrice: 100, amount: 1000, sortOrder: 1, backorderedQuantity: 1 },
    { id: "OI-2", salesOrderId: "SO-1", itemId: "ITEM-A", inputType: "MASTER", quantity: 10, unitPrice: 100, amount: 1000, sortOrder: 2, backorderedQuantity: 3 },
    { id: "OI-3", salesOrderId: "SO-1", itemId: "ITEM-B", inputType: "MASTER", quantity: 4, unitPrice: 100, amount: 400, sortOrder: 3, backorderedQuantity: 0 },
  ]);
  await db.insert(schema.salesOrderItemReservations).values([
    { id: "LED-1", salesOrderItemId: "OI-1", warehouseId: "WH1", reservedQuantity: 3, createdAt: t1, updatedAt: t1 },
    { id: "LED-2", salesOrderItemId: "OI-1", warehouseId: "WH2", reservedQuantity: 4, createdAt: t1, updatedAt: t1 },
    { id: "LED-3", salesOrderItemId: "OI-1", warehouseId: "WH1", reservedQuantity: 2, createdAt: t2, updatedAt: t2 },
    { id: "LED-4", salesOrderItemId: "OI-2", warehouseId: "WH2", reservedQuantity: 5, createdAt: t1, updatedAt: t1 },
  ]);
  await db.insert(schema.warehouseStockReservations).values([
    { itemId: "ITEM-A", warehouseId: "WH1", reservedQuantity: 5, updatedAt: now },
    { itemId: "ITEM-A", warehouseId: "WH2", reservedQuantity: 9, updatedAt: now },
    { itemId: "ITEM-B", warehouseId: "WH1", reservedQuantity: 0, updatedAt: now },
  ]);
}

async function dumpState() {
  const counters = await db.select().from(schema.warehouseStockReservations);
  const ledger = await db.select().from(schema.salesOrderItemReservations);
  const orderItems = await db.select().from(schema.salesOrderItems);
  return {
    counters: counters
      .map((r) => [`${r.itemId}/${r.warehouseId}`, r.reservedQuantity, r.updatedAt.getTime()])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ledger: ledger
      .map((r) => [r.id, r.salesOrderItemId, r.warehouseId, r.reservedQuantity, r.updatedAt.getTime()])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    backorders: orderItems.map((r) => [r.id, r.backorderedQuantity]).sort(),
  };
}

// 従来の処理(明細ごとに ledger を読み、消費・カウンタの減算・欠品の書込みを行う)。比較の基準
async function legacyAdjust(orderItemId: string, itemId: string, backordered: number, quantity: number): Promise<number> {
  if (quantity <= 0) return backordered;
  const fromBackorder = roundQuantity(Math.min(Math.max(backordered, 0), quantity));
  const fromReservation = roundQuantity(quantity - fromBackorder);
  if (fromReservation > 0) {
    const rows = await db
      .select()
      .from(schema.salesOrderItemReservations)
      .where(eq(schema.salesOrderItemReservations.salesOrderItemId, orderItemId))
      .orderBy(asc(schema.salesOrderItemReservations.createdAt));
    const statements: BatchItem<"sqlite">[] = [];
    const consumed: Array<{ warehouseId: string; quantity: number }> = [];
    let remaining = roundQuantity(fromReservation);
    for (const row of rows) {
      if (remaining <= 0) break;
      const rowQuantity = roundQuantity(row.reservedQuantity);
      const take = Math.min(rowQuantity, remaining);
      if (take <= 0) continue;
      statements.push(
        take === rowQuantity
          ? db.delete(schema.salesOrderItemReservations).where(eq(schema.salesOrderItemReservations.id, row.id))
          : db
              .update(schema.salesOrderItemReservations)
              .set({ reservedQuantity: roundQuantity(rowQuantity - take), updatedAt: now })
              .where(eq(schema.salesOrderItemReservations.id, row.id)),
      );
      consumed.push({ warehouseId: row.warehouseId, quantity: take });
      remaining = roundQuantity(remaining - take);
    }
    if (statements.length > 0) await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    for (const line of consumed) {
      await db
        .update(schema.warehouseStockReservations)
        .set({
          reservedQuantity: sql`MAX(ROUND(${schema.warehouseStockReservations.reservedQuantity} - ${roundQuantity(line.quantity)}, 3), 0)`,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.warehouseStockReservations.itemId, itemId),
            eq(schema.warehouseStockReservations.warehouseId, line.warehouseId),
          ),
        );
    }
  }
  return roundQuantity(backordered - fromBackorder);
}

// 出荷行の並び(同じ受注明細が複数回出てくる場合を含む)。欠品数量は、読んだ時点の値(DBの値)
const SHIPMENTS = [
  { id: "OI-1", quantity: 6 }, // 欠品1を外し、残り5を古い順に消費(WH1 3 → WH2 2 を部分消費)
  { id: "OI-1", quantity: 2 }, // 欠品は0になっているので、2を引当から消費
  { id: "OI-2", quantity: 2 }, // 欠品3から2を外す
  { id: "OI-2", quantity: 10 }, // 残りの欠品1を外し、引当の WH2 5 を消費
  { id: "OI-3", quantity: 4 }, // 引当の無い明細: 欠品も引当も変えない
  { id: "OI-2", quantity: 0 }, // 数量0は何もしない
];

async function snapshotOrderItems() {
  return await db.select().from(schema.salesOrderItems);
}

beforeEach(async () => {
  await seed();
});

describe("BUG-166: 直送の出庫の引当・欠品の調整は明細ごとの従来の処理と同じ結果になる", () => {
  it("同じ受注明細が複数の出荷行を指す場合も含めて、ledger・カウンタ・欠品が同じ", async () => {
    // 従来の処理
    const initialState = await dumpState();
    const orderItems = await snapshotOrderItems();
    const legacyItems = new Map(orderItems.map((o) => [o.id, { ...o }]));
    for (const s of SHIPMENTS) {
      const orderItem = legacyItems.get(s.id)!;
      const next = await legacyAdjust(orderItem.id, orderItem.itemId!, orderItem.backorderedQuantity, s.quantity);
      if (next !== orderItem.backorderedQuantity) {
        await db.update(schema.salesOrderItems).set({ backorderedQuantity: next }).where(eq(schema.salesOrderItems.id, orderItem.id));
        orderItem.backorderedQuantity = next;
      }
    }
    const legacyState = await dumpState();

    // 新しい処理(読みは1回。同じ読んだ時点の値を使う)
    await seed();
    const snapshot = await snapshotOrderItems();
    const byId = new Map(snapshot.map((o) => [o.id, o]));
    await adjustReservationsForDirectShipment(
      WarehouseStockReservationRepository.fromDb(db),
      SHIPMENTS.map((s) => ({ orderItem: { ...byId.get(s.id)!, itemId: byId.get(s.id)!.itemId! }, quantity: s.quantity })),
      now,
    );
    const batchedState = await dumpState();

    expect(batchedState).toEqual(legacyState);
    // 何かしら変わっている(比べる対象が空でないこと)
    expect(batchedState).not.toEqual(initialState);
    // 欠品は全部外れ、引当は WH2 の分が一部だけ残る(古い順に消費した結果)
    expect(batchedState.backorders).toEqual([
      ["OI-1", 0],
      ["OI-2", 0],
      ["OI-3", 0],
    ]);
  });

  it("引当の無い受注明細・数量0だけの時は何も書かない", async () => {
    const before = await dumpState();
    await adjustReservationsForDirectShipment(
      WarehouseStockReservationRepository.fromDb(db),
      [{ orderItem: { id: "OI-3", itemId: "ITEM-B", backorderedQuantity: 0 }, quantity: 0 }],
      now,
    );
    expect(await dumpState()).toEqual(before);
  });
});
