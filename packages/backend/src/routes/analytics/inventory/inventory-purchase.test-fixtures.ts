import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";

// 発注残(GET /purchase-backlog)と、仕入を基準にした ABC 分析(GET /abc?basis=purchases)の共通の準備
export const now = new Date();
export const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };
const DAY_MS = 86400000;

export const jst = (ymd: string) => new Date(`${ymd}T00:00:00+09:00`);
export const ymdOffset = (ymd: string, days: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** 発注・仕入・売上・マスタを空にして基本のマスタを入れる(依存の順に消す)。各テストの beforeEach から呼ぶ */
export async function resetPurchaseFixtures(db: AppDb) {
  await db.delete(schema.itemReceiptItems);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.partners);
  await db.delete(schema.accounts);
  await db.delete(schema.units);

  await db.insert(schema.units).values({ code: "PCS", name: "個", status: "active", ...audit });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "在庫", status: "active", ...audit });
  await db.insert(schema.partners).values([
    { id: "S-1", name: "仕入先X", ...audit },
    { id: "S-2", name: "仕入先Y", ...audit },
  ]);
  await db.insert(schema.items).values([
    { id: "ITEM-A", name: "品目A", baseUnitCode: "PCS", isSales: true, isPurchased: true, ...audit },
    { id: "ITEM-B", name: "品目B", baseUnitCode: "PCS", isSales: true, isPurchased: true, ...audit },
    { id: "ITEM-P", name: "品目P", baseUnitCode: "PCS", isSales: true, isPurchased: true, ...audit },
    { id: "ITEM-Q", name: "品目Q", baseUnitCode: "PCS", isSales: true, isPurchased: true, ...audit },
    { id: "ITEM-R", name: "品目R", baseUnitCode: "PCS", isSales: true, isPurchased: true, ...audit },
    { id: "ITEM-N", name: "品目N", baseUnitCode: "PCS", isSales: true, isPurchased: true, ...audit },
    { id: "ITEM-SVC", name: "設置作業", baseUnitCode: "PCS", isSales: true, isPurchased: true, isService: true, ...audit },
  ]);
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...audit });
  await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "A-1", ...audit });
}
