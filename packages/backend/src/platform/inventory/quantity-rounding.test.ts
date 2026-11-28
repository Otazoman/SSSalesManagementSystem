import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import { StockReservationRepository } from "./stock-reservation.repository";
import { WarehouseStockReservationRepository } from "./warehouse-stock-reservation.repository";

// TSK-015: 引当(品目ごと・倉庫ごと)は、在庫の合計と引当済みの差を小数3桁に丸めて比べ、足した結果も丸める
const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

async function seedStock(quantity: number) {
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit }).onConflictDoNothing();
  await db.insert(schema.accounts).values({ code: "ACC-Q", name: "商品", ...audit }).onConflictDoNothing();
  await db.insert(schema.warehouses).values({ id: "WH-Q", name: "倉庫", ...audit }).onConflictDoNothing();
  await db.insert(schema.locations).values({ id: "LOC-Q", warehouseId: "WH-Q", name: "A-1", ...audit }).onConflictDoNothing();
  await db.insert(schema.items).values({ id: "ITEM-Q", name: "ITEM-Q", baseUnitCode: "PCS", accountCode: "ACC-Q", ...audit }).onConflictDoNothing();
  await db.insert(schema.stocks).values({
    id: "S-Q",
    itemId: "ITEM-Q",
    warehouseId: "WH-Q",
    locationId: "LOC-Q",
    lotNumber: "NONE",
    accountCode: "ACC-Q",
    qualityStatus: "NORMAL",
    quantity,
    updatedAt: now,
  });
}

beforeEach(async () => {
  await db.delete(schema.itemStockReservations);
  await db.delete(schema.warehouseStockReservations);
  await db.delete(schema.stocks);
});

describe("TSK-015: 品目ごとの引当の小数の誤差", () => {
  it("誤差を含む在庫(0.29999999999999993)を、0.1 と 0.2 で全部引き当てられ、引当済みはちょうど 0.3", async () => {
    await seedStock(0.7 - 0.4);
    const repo = new StockReservationRepository(env.DB);
    expect(await repo.tryReserve("ITEM-Q", 0.1, now)).toBe(true);
    expect(await repo.tryReserve("ITEM-Q", 0.2, now)).toBe(true);
    expect(await repo.getReservedQuantity("ITEM-Q")).toBe(0.3);
    expect(await repo.tryReserve("ITEM-Q", 0.001, now)).toBe(false);
  });

  it("解放した結果も丸める(0.3 から 0.1 を解放すると 0.2)", async () => {
    await seedStock(1);
    const repo = new StockReservationRepository(env.DB);
    await repo.tryReserve("ITEM-Q", 0.1, now);
    await repo.tryReserve("ITEM-Q", 0.2, now);
    await repo.release("ITEM-Q", 0.1, now);
    expect(await repo.getReservedQuantity("ITEM-Q")).toBe(0.2);
  });
});

describe("TSK-015: 倉庫ごとの引当の小数の誤差", () => {
  it("誤差を含む在庫(0.29999999999999993)を、0.1 と 0.2 で全部引き当てられ、空きはちょうど 0", async () => {
    await seedStock(0.7 - 0.4);
    const repo = new WarehouseStockReservationRepository(env.DB);
    expect(await repo.tryReserve("ITEM-Q", "WH-Q", 0.1, now)).toBe(true);
    expect(await repo.tryReserve("ITEM-Q", "WH-Q", 0.2, now)).toBe(true);
    const [available] = await repo.getAvailableByWarehouse("ITEM-Q");
    expect(available.available).toBe(0);
    expect(await repo.tryReserve("ITEM-Q", "WH-Q", 0.001, now)).toBe(false);
  });

  it("解放した結果も丸める(0.3 から 0.1 を解放すると、空きは 0.8)", async () => {
    await seedStock(1);
    const repo = new WarehouseStockReservationRepository(env.DB);
    await repo.tryReserve("ITEM-Q", "WH-Q", 0.1, now);
    await repo.tryReserve("ITEM-Q", "WH-Q", 0.2, now);
    await repo.release("ITEM-Q", "WH-Q", 0.1, now);
    const [available] = await repo.getAvailableByWarehouse("ITEM-Q");
    expect(available.available).toBe(0.8);
  });
});
