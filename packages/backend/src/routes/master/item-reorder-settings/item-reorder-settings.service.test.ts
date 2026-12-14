import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { queryCountingEnv } from "../../../../test/support/query-counter";
import { ItemReorderSettingsRepository } from "./item-reorder-settings.repository";
import { ItemReorderSettingsService } from "./item-reorder-settings.service";
import type { RequestScope } from "../../../platform/http/request-scope";

// BUG-161: 発注点の候補(getLowStockCandidates)を品目ごとに在庫を読まず、まとめて読むこと。
// 結果が正しいこと(倉庫・品質・直送倉庫・引当の扱い)と、件数によらず問い合わせ回数が同じことを確かめる
const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };
const ITEM_COUNT = 30;
const itemId = (i: number) => `ITEM-${String(i).padStart(2, "0")}`;

// 1文のバインド変数は100個までのため、小分けにして入れる
async function insertInChunks<T>(rows: T[], size: number, insert: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

// 品目 i: WH-A に在庫 i、i%5==1 は品質不良の在庫100(数えない)、i%3==0 は引当 2.5、i%4==3 は仮登録の発注点(使わない)
// 品目0のみ、直送倉庫 WH-D に在庫500と発注点を持つ(直送倉庫の在庫は数えない)
async function seed(n: number) {
  for (const table of [
    schema.itemReorderSettings,
    schema.warehouseStockReservations,
    schema.stocks,
    schema.locations,
    schema.warehouses,
    schema.items,
  ]) {
    await db.delete(table);
  }
  await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", ...audit }).onConflictDoNothing();
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit }).onConflictDoNothing();
  await db.insert(schema.taxCategories).values({ code: "TAX_10", name: "10%", taxType: "STANDARD", taxRate: 0.1, ...audit }).onConflictDoNothing();
  await db.insert(schema.warehouses).values([
    { id: "WH-A", name: "本社倉庫", ...audit },
    { id: "WH-D", name: "直送", warehouseType: "DIRECT", ...audit },
  ]);
  await db.insert(schema.locations).values([
    { id: "LOC-A", warehouseId: "WH-A", name: "A-1", ...audit },
    { id: "LOC-D", warehouseId: "WH-D", name: "D-1", ...audit },
  ]);
  const items = Array.from({ length: n }, (_, i) => ({ id: itemId(i), name: `品目${i}`, baseUnitCode: "PCS", accountCode: "ACC1", ...audit }));
  await insertInChunks(items, 4, (chunk) => db.insert(schema.items).values(chunk));

  const stocks = Array.from({ length: n }, (_, i) => ({
    id: `STOCK-A-${i}`, itemId: itemId(i), warehouseId: "WH-A", locationId: "LOC-A", lotNumber: "NONE", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: i, updatedAt: now,
  }));
  stocks.push(...items.filter((_, i) => i % 5 === 1).map((item, k) => ({
    id: `STOCK-Q-${k}`, itemId: item.id, warehouseId: "WH-A", locationId: "LOC-A", lotNumber: "NONE", accountCode: "ACC1", qualityStatus: "DEFECTIVE", quantity: 100, updatedAt: now,
  })));
  stocks.push({ id: "STOCK-D-0", itemId: itemId(0), warehouseId: "WH-D", locationId: "LOC-D", lotNumber: "NONE", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 500, updatedAt: now });
  await insertInChunks(stocks, 4, (chunk) => db.insert(schema.stocks).values(chunk));

  const reservations = items.filter((_, i) => i % 3 === 0).map((item) => ({ itemId: item.id, warehouseId: "WH-A", reservedQuantity: 2.5, updatedAt: now }));
  await insertInChunks(reservations, 4, (chunk) => db.insert(schema.warehouseStockReservations).values(chunk));

  const settings = items.map((item, i) => ({
    id: `RS-${i}`, itemId: item.id, warehouseId: "WH-A", reorderPoint: 10, safetyStock: 20, status: i % 4 === 3 ? "temporary" : "active", ...audit,
  }));
  settings.push({ id: "RS-D-0", itemId: itemId(0), warehouseId: "WH-D", reorderPoint: 10, safetyStock: 20, status: "active", ...audit });
  await insertInChunks(settings, 4, (chunk) => db.insert(schema.itemReorderSettings).values(chunk));
}

// 期待値: 利用可能 = 在庫 - 引当(小数3桁)。利用可能 < 発注点 の active な設定だけ、提案数量 = max(安全在庫 - 利用可能, 0)
function expectedCandidates(n: number) {
  const result = new Map<string, { currentStock: number; suggestedQuantity: number }>();
  for (let i = 0; i < n; i++) {
    if (i % 4 === 3) continue;
    const available = i - (i % 3 === 0 ? 2.5 : 0);
    if (available < 10) result.set(`${itemId(i)}|WH-A`, { currentStock: available, suggestedQuantity: Math.max(20 - available, 0) });
  }
  result.set(`${itemId(0)}|WH-D`, { currentStock: 0, suggestedQuantity: 20 });
  return result;
}

// 件数 n で発注点の候補を読み、問い合わせ回数を返す
async function measure(n: number) {
  await seed(n);
  const counter = queryCountingEnv();
  const repo = new ItemReorderSettingsRepository(counter.env.DB);
  const service = new ItemReorderSettingsService(repo, { env: counter.env } as unknown as RequestScope);
  const candidates = await service.getLowStockCandidates();
  return { candidates, count: counter.count };
}

describe("ItemReorderSettingsService.getLowStockCandidates(BUG-161)", () => {
  it("30品目で、利用可能数量・提案数量・対象の絞り込みが正しい", async () => {
    const { candidates } = await measure(ITEM_COUNT);
    const actual = new Map(candidates.map((c) => [`${c.itemId}|${c.warehouseId}`, c]));
    const expected = expectedCandidates(ITEM_COUNT);

    expect([...actual.keys()].sort()).toEqual([...expected.keys()].sort());
    for (const [key, exp] of expected) {
      expect(actual.get(key)?.currentStock, key).toBeCloseTo(exp.currentStock, 3);
      expect(actual.get(key)?.suggestedQuantity, key).toBeCloseTo(exp.suggestedQuantity, 3);
    }
  });

  it("10品目と30品目で、問い合わせ回数が同じ", async () => {
    const small = await measure(10);
    const large = await measure(ITEM_COUNT);
    expect(small.count).toBeGreaterThan(0);
    expect(large.count).toBe(small.count);
  });
});
