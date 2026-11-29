import { and, gt, inArray } from "drizzle-orm";
import * as schema from "../../db/schema";
import type { AppDb } from "../db/create-db";
import { fetchInChunks } from "../repository/chunked-fetch";

/**
 * TSK-016: 入庫・出庫の明細の確認で、明細ごとに読んでいた品目・倉庫・ロケーション・勘定科目・ロケーションの在庫を、
 * 伝票の全明細の分まとめて読む(D1 を使う回数を明細の数によらず一定にする)。
 * 読む内容は、明細ごとに読んでいた時(ProductsRepository.findProductById・WarehousesRepository.findById・
 * LocationsRepository.findById・AccountsRepository.findByCode・StockRepository.findAvailableStocksAtLocation)と同じ。
 * 見つからなければ null(在庫は空の配列)
 */
export async function loadItemsById(db: AppDb, ids: string[]) {
  const rows = await fetchInChunks(ids, (chunk) => db.select().from(schema.items).where(inArray(schema.items.id, chunk)));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id: string) => byId.get(id) ?? null;
}

export async function loadWarehousesById(db: AppDb, ids: string[]) {
  const rows = await fetchInChunks(ids, (chunk) =>
    db.select().from(schema.warehouses).where(inArray(schema.warehouses.id, chunk)),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id: string) => byId.get(id) ?? null;
}

export async function loadLocationsById(db: AppDb, ids: string[]) {
  const rows = await fetchInChunks(ids, (chunk) =>
    db.select().from(schema.locations).where(inArray(schema.locations.id, chunk)),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id: string) => byId.get(id) ?? null;
}

export async function loadAccountsByCode(db: AppDb, codes: string[]) {
  const rows = await fetchInChunks(codes, (chunk) =>
    db.select().from(schema.accounts).where(inArray(schema.accounts.code, chunk)),
  );
  const byCode = new Map(rows.map((row) => [row.code, row]));
  return (code: string) => byCode.get(code) ?? null;
}

/** ロケーションごとの、数量が0より大きい在庫(findAvailableStocksAtLocation と同じ条件) */
export async function loadAvailableStocksByLocation(db: AppDb, locationIds: string[]) {
  const rows = await fetchInChunks(locationIds, (chunk) =>
    db
      .select()
      .from(schema.stocks)
      .where(and(inArray(schema.stocks.locationId, chunk), gt(schema.stocks.quantity, 0))),
  );
  const byLocation = new Map<string, typeof rows>();
  for (const row of rows) byLocation.set(row.locationId, [...(byLocation.get(row.locationId) ?? []), row]);
  return (locationId: string) => byLocation.get(locationId) ?? [];
}
