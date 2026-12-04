import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../src/db/schema";
import type { Env } from "../../src/types/env";

// 在庫の月次の締めのテスト用の共通処理(マスタ・在庫の動き・仕入の投入、リクエストの送信)

export const db = drizzle(env.DB, { schema });
const now = new Date();
export const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

/** 日本時間の日付の0時(秒は Date のまま渡す) */
export const jst = (ymd: string, time = "00:00:00") => new Date(`${ymd}T${time}+09:00`);

/** テストで使うテーブルを、依存の順に空にする */
export async function clearInventoryCostTables() {
  await db.delete(schema.itemMonthlyCosts);
  await db.delete(schema.itemOpeningCosts);
  await db.delete(schema.inventoryCostClosings);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.stockTransactions);
  await db.delete(schema.stocks);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.partners);
  await db.delete(schema.units);
}

/** 基本のマスタ: 単位・取引先・倉庫・ロケーション・品目(通常品目 A〜E と サービス品目) */
export async function seedMasters() {
  await db.insert(schema.units).values({ code: "PCS", name: "個", status: "active", ...audit });
  await db.insert(schema.partners).values({ id: "P-1", name: "仕入先A", ...audit });
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", ...audit });
  await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "A-1", ...audit });
  await db.insert(schema.items).values([
    { id: "ITEM-A", name: "品目A", baseUnitCode: "PCS", isPurchased: true, ...audit },
    { id: "ITEM-B", name: "品目B", baseUnitCode: "PCS", isPurchased: true, ...audit },
    { id: "ITEM-D", name: "品目D", baseUnitCode: "PCS", isPurchased: true, ...audit },
    { id: "ITEM-E", name: "品目E", baseUnitCode: "PCS", isPurchased: true, ...audit },
    { id: "ITEM-SVC", name: "設置作業", baseUnitCode: "PCS", isPurchased: true, isService: true, ...audit },
  ]);
}

/** 在庫の動き(created_at は日本時間の日時。quantity は符号付き) */
export async function addStockMove(id: string, itemId: string, quantity: number, at: Date) {
  await db.insert(schema.stockTransactions).values({
    id,
    itemId,
    warehouseId: "WH1",
    locationId: "LOC1",
    quantity,
    type: "TEST",
    createdBy: "EMP001",
    createdAt: at,
  });
}

export interface SeedPurchaseLine {
  itemId: string;
  quantity: number;
  unitPrice: number;
  /** 金額(省略時は数量 × 単価) */
  amount?: number;
}

/** 承認済みの仕入伝票(仕入日・区分・明細)。updatedAt を省略すると仕入日と同じ日時 */
export async function seedPurchase(
  id: string,
  recognitionDate: Date,
  documentType: "PURCHASE" | "RETURN" | "DISCOUNT" | "CORRECTION",
  lines: SeedPurchaseLine[],
  updatedAt: Date = recognitionDate,
) {
  await db.insert(schema.purchaseRecognitions).values({
    id,
    partnerId: "P-1",
    recognitionDate,
    status: "APPROVED",
    documentType,
    totalAmount: 0,
    taxAmount: 0,
    createdBy: "EMP001",
    createdAt: recognitionDate,
    updatedBy: "EMP001",
    updatedAt,
  });
  await db.insert(schema.purchaseRecognitionItems).values(
    lines.map((l, i) => ({
      id: `${id}-L${i + 1}`,
      purchaseRecognitionId: id,
      itemId: l.itemId,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      amount: l.amount ?? l.quantity * l.unitPrice,
      sortOrder: i + 1,
    })),
  );
}

/** リクエストを送る(ルーターを直接呼ぶ。cookie は呼び出し側で付ける) */
export async function send(
  router: { request: (input: string, init?: RequestInit, e?: unknown, ctx?: ExecutionContext) => Response | Promise<Response> },
  path: string,
  init: RequestInit = {},
  cookie?: string,
): Promise<Response> {
  const ctx = createExecutionContext();
  const headers = new Headers(init.headers);
  if (cookie) headers.set("Cookie", cookie);
  const res = await router.request(path, { ...init, headers }, env as Env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

export function postJson(body: unknown): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

/** 締めた月の計算結果の行(品目ごと) */
export async function monthRows(month: string) {
  return db.select().from(schema.itemMonthlyCosts).where(eq(schema.itemMonthlyCosts.month, month));
}
