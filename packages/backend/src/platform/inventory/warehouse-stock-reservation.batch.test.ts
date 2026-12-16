// BUG-166: 受注全体の一括引当(reserveOrderItemsWarehouseAware)が、従来の1明細ずつの処理(reserveOrderItemsOneByOne)と
// 同じ結果・同じ書込みになることを確かめる。加えて、読んでから書くまでに在庫が取り合われた時の引き直しを確かめる。
import { describe, it, expect, beforeEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import {
  WarehouseStockReservationRepository,
  reserveOrderItemsWarehouseAware,
  reserveOrderItemsOneByOne,
  type WarehouseAwareOrderItem,
} from "./warehouse-stock-reservation.repository";
import { DIRECT_SHIPMENT_WAREHOUSE_TYPE } from "./direct-shipment-warehouse";

const db = drizzle(env.DB, { schema });
const now = new Date("2026-12-01T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

async function clearDb() {
  await db.delete(schema.salesOrderItemReservations);
  await db.delete(schema.warehouseStockReservations);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.stocks);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.partners);
}

// 在庫・既存の引当・品目(サービス品目を含む)・受注明細の行を用意する。lines の明細は受注明細として保存する
async function seed(lines: WarehouseAwareOrderItem[]) {
  await clearDb();
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", ...audit });
  await db.insert(schema.warehouses).values([
    { id: "WH1", name: "本社倉庫", ...audit },
    { id: "WH2", name: "第2倉庫", ...audit },
    { id: "WH3", name: "外部倉庫", warehouseType: "EXTERNAL", ...audit },
    { id: "WHD", name: "直送", warehouseType: DIRECT_SHIPMENT_WAREHOUSE_TYPE, ...audit },
  ]);
  await db.insert(schema.locations).values([
    { id: "L1", warehouseId: "WH1", name: "棚1", ...audit },
    { id: "L2", warehouseId: "WH2", name: "棚2", ...audit },
    { id: "L3", warehouseId: "WH3", name: "棚3", ...audit },
    { id: "LD", warehouseId: "WHD", name: "直送棚", ...audit },
  ]);
  await db.insert(schema.partners).values({ id: "P1", name: "取引先", creditLimit: 0, ...audit });
  await db.insert(schema.items).values([
    { id: "ITEM-A", name: "A", baseUnitCode: "PCS", accountCode: "ACC1", ...audit },
    { id: "ITEM-B", name: "B", baseUnitCode: "PCS", accountCode: "ACC1", ...audit },
    { id: "ITEM-C", name: "C", baseUnitCode: "PCS", accountCode: "ACC1", ...audit },
    { id: "ITEM-S", name: "サービス", baseUnitCode: "PCS", accountCode: "ACC1", isService: true, ...audit },
  ]);
  const stock = (id: string, itemId: string, warehouseId: string, locationId: string, quantity: number, qualityStatus = "NORMAL") => ({
    id,
    itemId,
    warehouseId,
    locationId,
    lotNumber: "NONE",
    accountCode: "ACC1",
    qualityStatus,
    quantity,
    updatedAt: now,
  });
  await db.insert(schema.stocks).values([
    stock("S-A1", "ITEM-A", "WH1", "L1", 5),
    stock("S-A2", "ITEM-A", "WH2", "L2", 7),
    stock("S-A2H", "ITEM-A", "WH2", "L2", 3, "HOLD"), // 品質保留は引き当てない
    stock("S-A3", "ITEM-A", "WH3", "L3", 4),
    stock("S-AD", "ITEM-A", "WHD", "LD", 10), // 直送用の倉庫からは引き当てない
    stock("S-B1", "ITEM-B", "WH1", "L1", 3),
    stock("S-B3", "ITEM-B", "WH3", "L3", 6),
    stock("S-C2", "ITEM-C", "WH2", "L2", 2),
  ]);
  // 既存の引当: A は WH2 で2 引当済み、B は WH1 で1 引当済み
  await db.insert(schema.warehouseStockReservations).values([
    { itemId: "ITEM-A", warehouseId: "WH2", reservedQuantity: 2, updatedAt: now },
    { itemId: "ITEM-B", warehouseId: "WH1", reservedQuantity: 1, updatedAt: now },
  ]);
  await db.insert(schema.salesOrders).values({ id: "SO-1", partnerId: "P1", orderDate: now, status: "APPROVED", ...audit });
  await db.insert(schema.salesOrderItems).values(
    lines.map((line, i) => ({
      id: line.id,
      salesOrderId: "SO-1",
      itemId: line.itemId,
      inputType: line.inputType ?? "MASTER",
      quantity: line.quantity,
      unitPrice: 100,
      amount: 100 * line.quantity,
      sortOrder: i,
      backorderedQuantity: 0,
    })),
  );
}

// DB の引当の状態(カウンタ・ledger・バックオーダー)を、比べやすい形で読む
async function dumpState() {
  const counters = await db.select().from(schema.warehouseStockReservations);
  const ledger = await db.select().from(schema.salesOrderItemReservations);
  const orderItems = await db.select().from(schema.salesOrderItems);
  return {
    counters: counters
      .map((r) => ({ itemId: r.itemId, warehouseId: r.warehouseId, reservedQuantity: r.reservedQuantity, updatedAt: r.updatedAt.getTime() }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    // ledger の id は乱数のため比べない
    ledger: ledger
      .map((r) => ({ salesOrderItemId: r.salesOrderItemId, warehouseId: r.warehouseId, reservedQuantity: r.reservedQuantity, createdAt: r.createdAt.getTime(), updatedAt: r.updatedAt.getTime() }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    backorders: orderItems.map((r) => [r.id, r.backorderedQuantity]).sort(),
  };
}

function line(id: string, itemId: string | null, quantity: number, opts: { inputType?: string; request?: unknown } = {}): WarehouseAwareOrderItem {
  return {
    id,
    itemId,
    quantity,
    inputType: opts.inputType ?? "MASTER",
    warehouseAllocationRequest: opts.request === undefined ? null : JSON.stringify(opts.request),
  };
}

// 同じ初期状態から、新しい方式と従来の方式で引当を行い、戻り値と書き込んだ結果が同じことを確かめる
async function expectSameAsOneByOne(lines: WarehouseAwareOrderItem[]) {
  await seed(lines);
  const batched = await reserveOrderItemsWarehouseAware(WarehouseStockReservationRepository.fromDb(db), lines, now);
  const batchedState = await dumpState();

  await seed(lines);
  const oneByOne = await reserveOrderItemsOneByOne(WarehouseStockReservationRepository.fromDb(db), lines, now);
  const oneByOneState = await dumpState();

  expect([...batched.entries()]).toEqual([...oneByOne.entries()]);
  expect(batchedState).toEqual(oneByOneState);
  return batched;
}

beforeEach(async () => {
  await clearDb();
});

describe("BUG-166: 一括の引当は1明細ずつの従来の処理と同じ結果になる", () => {
  it("同じ品目の複数行・複数倉庫にまたがる自動割当(在庫が多い順、部分引当の後に次の倉庫へ)", async () => {
    const lines = [
      line("SOI-1", "ITEM-A", 6),
      line("SOI-2", "ITEM-A", 5),
      line("SOI-3", "ITEM-A", 4),
      line("SOI-4", "ITEM-B", 4),
      line("SOI-5", "ITEM-A", 1),
    ];
    const results = await expectSameAsOneByOne(lines);
    // 先頭の明細は WH1(5)と WH2(5)の順で引き、残りを WH2 の残りから取る
    expect(results.get("SOI-1")?.reservations).toEqual([
      { warehouseId: "WH1", quantity: 5 },
      { warehouseId: "WH2", quantity: 1 },
    ]);
  });

  it("倉庫内訳の指定(同じ倉庫が複数行・指定が在庫を超える・他の明細との取り合い)", async () => {
    const lines = [
      line("SOI-1", "ITEM-A", 6, { request: [{ warehouseId: "WH2", quantity: 3 }, { warehouseId: "WH2", quantity: 4 }, { warehouseId: "WH1", quantity: 10 }] }),
      line("SOI-2", "ITEM-C", 3, { request: [{ warehouseId: "WH2", quantity: 5 }] }),
      line("SOI-3", "ITEM-B", 2),
      line("SOI-4", "ITEM-A", 2, { request: [{ warehouseId: "WHD", quantity: 2 }] }),
    ];
    const results = await expectSameAsOneByOne(lines);
    expect(results.get("SOI-2")?.backorderedQuantity).toBe(1);
  });

  it("在庫不足(バックオーダー)・直送用の倉庫・サービス品目・対象外の行", async () => {
    const lines = [
      line("SOI-1", "ITEM-B", 100),
      line("SOI-2", "ITEM-A", 1, { request: [{ warehouseId: "WHD", quantity: 1 }] }),
      line("SOI-3", "ITEM-S", 2),
      line("SOI-4", "ITEM-A", 2, { inputType: "DIRECT" }),
      line("SOI-5", null, 2),
    ];
    const results = await expectSameAsOneByOne(lines);
    expect(results.get("SOI-1")?.backorderedQuantity).toBe(92);
    expect(results.has("SOI-3")).toBe(false);
    expect(results.has("SOI-4")).toBe(false);
    expect(results.has("SOI-5")).toBe(false);
  });

  it("対象の明細が無い時は何も書かない", async () => {
    const lines = [line("SOI-1", "ITEM-S", 2)];
    const results = await expectSameAsOneByOne(lines);
    expect(results.size).toBe(0);
  });
});

describe("BUG-166: 読んでから書くまでに在庫が取り合われた時", () => {
  it("一括の書込みは在庫不足で取り消され、1明細ずつの処理で引き直す(途中の書込みは残らない)", async () => {
    const lines = [line("SOI-1", "ITEM-A", 10)];
    await seed(lines);
    const repo = WarehouseStockReservationRepository.fromDb(db);
    // 読んだ後に、他の処理が WH1 の在庫(5)を全部引き当てた状況を作る(読んだ値は古いままになる)
    const original = repo.getAvailableByWarehouseForItems.bind(repo);
    const spy = vi.spyOn(repo, "getAvailableByWarehouseForItems").mockImplementation(async (itemIds: string[]) => {
      const snapshot = await original(itemIds);
      await repo.tryReserve("ITEM-A", "WH1", 5, now);
      return snapshot;
    });

    const results = await reserveOrderItemsWarehouseAware(repo, lines, now);
    expect(spy).toHaveBeenCalledTimes(1);
    // 引き直した結果: WH1 は残りが無いので、WH2(利用可能5)と WH3(4)を使い、残りは欠品
    expect(results.get("SOI-1")?.reservations).toEqual([
      { warehouseId: "WH2", quantity: 5 },
      { warehouseId: "WH3", quantity: 4 },
    ]);
    expect(results.get("SOI-1")?.backorderedQuantity).toBe(1);

    const state = await dumpState();
    // WH1 は他の処理の5だけ。一括の途中で書いた分(10)は取り消されている
    expect(state.counters.find((c) => c.warehouseId === "WH1")?.reservedQuantity).toBe(5);
    expect(state.ledger.map((l) => [l.warehouseId, l.reservedQuantity])).toEqual([
      ["WH2", 5],
      ["WH3", 4],
    ]);
    expect(state.backorders).toEqual([["SOI-1", 1]]);
    spy.mockRestore();
  });

  it("在庫不足以外のエラーはそのまま外に出す(引き直さない)", async () => {
    const lines = [line("SOI-1", "ITEM-A", 1)];
    await seed(lines);
    const repo = WarehouseStockReservationRepository.fromDb(db);
    const before = await dumpState();
    vi.spyOn(repo, "runBatch").mockRejectedValueOnce(new Error("boom"));
    await expect(reserveOrderItemsWarehouseAware(repo, lines, now)).rejects.toThrow("boom");
    // 書込みは1つも行われていない(引き直しもしない)
    expect(await dumpState()).toEqual(before);
  });
});
