import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { analyticsInventoryRouter as analyticsInventoryRouterBase } from "./index";
import { asUserWithScreenPermissions, sessionCookieOf } from "../../../../test/support/screen-permission";

// 注残・在庫・ABC分析(GET /api/analytics/inventory/*)の集計と権限

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };
const DAY_MS = 86400000;
// 日本時間の日付の0時
const jst = (ymd: string) => new Date(`${ymd}T00:00:00+09:00`);
const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS);

const router = asUserWithScreenPermissions(analyticsInventoryRouterBase, ["analytics_inventory"]);

async function request(path: string, init?: RequestInit, target = router) {
  const ctx = createExecutionContext();
  const res = await target.request(path, init, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function getJson(path: string) {
  const res = await request(path);
  return { res, body: (await res.json()) as any };
}

beforeEach(async () => {
  // 依存の順に消す(子 → 親)
  await db.delete(schema.itemMonthlyCosts);
  await db.delete(schema.itemOpeningCosts);
  await db.delete(schema.inventoryCostClosings);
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
  await db.insert(schema.partners).values([
    { id: "P-1", name: "得意先A", ...audit },
    { id: "P-2", name: "得意先B", ...audit },
  ]);
  await db.insert(schema.items).values([
    { id: "ITEM-A", name: "品目A", baseUnitCode: "PCS", isSales: true, ...audit },
    { id: "ITEM-B", name: "品目B", baseUnitCode: "PCS", isSales: true, ...audit },
    { id: "ITEM-C", name: "品目C", baseUnitCode: "PCS", isSales: true, ...audit },
    { id: "ITEM-P", name: "品目P", baseUnitCode: "PCS", isSales: true, ...audit },
    { id: "ITEM-Q", name: "品目Q", baseUnitCode: "PCS", isSales: true, ...audit },
    { id: "ITEM-R", name: "品目R", baseUnitCode: "PCS", isSales: true, ...audit },
    { id: "ITEM-N", name: "品目N", baseUnitCode: "PCS", isSales: true, ...audit },
    { id: "ITEM-SVC", name: "設置作業", baseUnitCode: "PCS", isSales: true, isService: true, ...audit },
  ]);
  await db.insert(schema.warehouses).values([
    { id: "WH1", name: "本社倉庫", ...audit },
    { id: "WH2", name: "第2倉庫", ...audit },
  ]);
  await db.insert(schema.locations).values([
    { id: "LOC1", warehouseId: "WH1", name: "A-1", ...audit },
    { id: "LOC2", warehouseId: "WH2", name: "B-1", ...audit },
  ]);
});

// ---- 受注残 ----

async function seedBacklogOrders() {
  // SO-1(承認済み・得意先A・受注日 2026-11-10)
  await db.insert(schema.salesOrders).values([
    { id: "SO-1", partnerId: "P-1", orderDate: jst("2026-11-10"), status: "APPROVED", totalAmount: 0, taxAmount: 0, ...audit },
    { id: "SO-2", partnerId: "P-2", orderDate: jst("2026-12-01"), status: "APPROVED", totalAmount: 0, taxAmount: 0, ...audit },
    { id: "SO-DRAFT", partnerId: "P-1", orderDate: jst("2026-11-10"), status: "DRAFT", totalAmount: 0, taxAmount: 0, ...audit },
  ]);
  await db.insert(schema.salesOrderItems).values([
    // 部分出荷: 10 のうち 4 出荷 → 残 6
    { id: "SOI-1", salesOrderId: "SO-1", itemId: "ITEM-A", itemName: "品目A", quantity: 10, unitPrice: 100, amount: 1000, sortOrder: 1, deliveryDate: "2026-11-20", ...audit },
    // 全部出荷 → 除外
    { id: "SOI-2", salesOrderId: "SO-1", itemId: "ITEM-B", itemName: "品目B", quantity: 5, unitPrice: 100, amount: 500, sortOrder: 2, ...audit },
    // サービス品目 → 除外
    { id: "SOI-3", salesOrderId: "SO-1", itemId: "ITEM-SVC", itemName: "設置作業", quantity: 2, unitPrice: 100, amount: 200, sortOrder: 3, ...audit },
    // 品目マスタに無い明細(item_id が NULL) → 除外
    { id: "SOI-4", salesOrderId: "SO-1", itemId: null, itemName: "直接入力", quantity: 3, unitPrice: 100, amount: 300, sortOrder: 4, ...audit },
    // 受注が下書き → 除外
    { id: "SOI-5", salesOrderId: "SO-DRAFT", itemId: "ITEM-A", itemName: "品目A", quantity: 7, unitPrice: 100, amount: 700, sortOrder: 1, ...audit },
    // 2件目の受注(得意先B・受注日 2026-12-01)。未出荷
    { id: "SOI-6", salesOrderId: "SO-2", itemId: "ITEM-C", itemName: "品目C", quantity: 2, unitPrice: 100, amount: 200, sortOrder: 1, ...audit },
  ]);
  // 承認済みの出荷: SOI-1 に 4、SOI-2 に 5(全部)
  await db.insert(schema.itemShipmentHeaders).values([
    { id: "SH-1", status: "APPROVED", shippedDate: jst("2026-11-15"), createdBy: "EMP001", createdAt: now, ...audit },
    // 未承認の出荷は数えない
    { id: "SH-2", status: "UNAPPROVED", shippedDate: jst("2026-11-16"), createdBy: "EMP001", createdAt: now, ...audit },
  ]);
  await db.insert(schema.itemShipmentItems).values([
    { id: "SHI-1", shipmentHeaderId: "SH-1", itemId: "ITEM-A", salesOrderItemId: "SOI-1", warehouseId: "WH1", locationId: "LOC1", shippedQuantity: 4, accountCode: "ACC1" },
    { id: "SHI-2", shipmentHeaderId: "SH-1", itemId: "ITEM-B", salesOrderItemId: "SOI-2", warehouseId: "WH1", locationId: "LOC1", shippedQuantity: 5, accountCode: "ACC1" },
    { id: "SHI-3", shipmentHeaderId: "SH-2", itemId: "ITEM-A", salesOrderItemId: "SOI-1", warehouseId: "WH1", locationId: "LOC1", shippedQuantity: 3, accountCode: "ACC1" },
  ]);
  await db.insert(schema.salesOrderItemReservations).values({
    id: "SOR-1",
    salesOrderItemId: "SOI-1",
    warehouseId: "WH1",
    reservedQuantity: 2,
    createdAt: now,
    updatedAt: now,
  });
}

describe("GET /backlog(受注残)", () => {
  it("部分出荷の明細は残数量だけ残り、全部出荷・サービス・品目なし・下書きの受注は除く", async () => {
    await seedBacklogOrders();
    const { res, body } = await getJson("/backlog");
    expect(res.status).toBe(200);
    const ids = body.map((r: any) => r.salesOrderItemId).sort();
    // SOI-1(残6)と SOI-6(残2)だけ。SOI-2 は全部出荷、SOI-3 はサービス、SOI-4 は品目なし、SOI-5 は下書き
    expect(ids).toEqual(["SOI-1", "SOI-6"]);

    const partial = body.find((r: any) => r.salesOrderItemId === "SOI-1");
    expect(partial).toMatchObject({
      salesOrderId: "SO-1",
      partnerId: "P-1",
      partnerName: "得意先A",
      itemId: "ITEM-A",
      quantity: 10,
      shippedQuantity: 4,
      remainingQuantity: 6,
      reservedQuantity: 2,
      deliveryDate: "2026-11-20",
    });
  });

  it("絞り込み: 得意先・品目・受注日の期間(終わりの日を含む)", async () => {
    await seedBacklogOrders();
    const byPartner = await getJson("/backlog?partnerId=P-2");
    expect(byPartner.body.map((r: any) => r.salesOrderItemId)).toEqual(["SOI-6"]);

    const byItem = await getJson("/backlog?itemId=ITEM-A");
    expect(byItem.body.map((r: any) => r.salesOrderItemId)).toEqual(["SOI-1"]);

    const byDate = await getJson("/backlog?orderDateFrom=2026-11-10&orderDateTo=2026-11-10");
    expect(byDate.body.map((r: any) => r.salesOrderItemId)).toEqual(["SOI-1"]);

    const outside = await getJson("/backlog?orderDateFrom=2026-12-02");
    expect(outside.body).toEqual([]);
  });

  it("受注日の期間の終わりが始めより前なら 400", async () => {
    const { res } = await getJson("/backlog?orderDateFrom=2026-12-02&orderDateTo=2026-12-01");
    expect(res.status).toBe(400);
  });
});

// ---- 在庫 ----

async function seedStock() {
  await db.insert(schema.stocks).values([
    // 品目A: 良品 10 + 破損 3(良品だけ数える)
    { id: "ST-A1", itemId: "ITEM-A", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 10, updatedAt: now },
    { id: "ST-A2", itemId: "ITEM-A", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "DAMAGED", quantity: 3, updatedAt: now },
    // 品目B: 良品 2(今日動いた)
    { id: "ST-B1", itemId: "ITEM-B", warehouseId: "WH2", locationId: "LOC2", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 2, updatedAt: now },
    // 品目C: 在庫 0 の行だけ(履歴なし)
    { id: "ST-C1", itemId: "ITEM-C", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 0, updatedAt: now },
    // サービス品目 → 除外
    { id: "ST-SVC", itemId: "ITEM-SVC", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 1, updatedAt: now },
  ]);
  await db.insert(schema.stockTransactions).values([
    // 品目A: 100 日前に動いた
    { id: "TX-A", itemId: "ITEM-A", warehouseId: "WH1", locationId: "LOC1", quantity: 10, type: "RECEIPT", createdBy: "EMP001", createdAt: daysAgo(100) },
    // 品目B: 今日
    { id: "TX-B", itemId: "ITEM-B", warehouseId: "WH2", locationId: "LOC2", quantity: 2, type: "RECEIPT", createdBy: "EMP001", createdAt: new Date() },
  ]);
  // 引当: 倉庫単位 WH1 で 4、旧方式(品目単位)で 2
  await db.insert(schema.warehouseStockReservations).values({ itemId: "ITEM-A", warehouseId: "WH1", reservedQuantity: 4, updatedAt: now });
  await db.insert(schema.itemStockReservations).values({ itemId: "ITEM-A", reservedQuantity: 2, updatedAt: now });
}

describe("GET /stock(在庫)", () => {
  it("在庫数量は良品だけ、引当済みと有効在庫を出し、サービス品目は除く。金額は含まない", async () => {
    await seedStock();
    const { res, body } = await getJson("/stock");
    expect(res.status).toBe(200);
    expect(body.rows.map((r: any) => r.itemId)).toEqual(["ITEM-A", "ITEM-B", "ITEM-C"]);
    const a = body.rows.find((r: any) => r.itemId === "ITEM-A");
    expect(a).toMatchObject({ itemName: "品目A", stockQuantity: 10, reservedQuantity: 6, availableQuantity: 4, daysSinceLastMove: 100 });
    expect(a).not.toHaveProperty("amount");
    expect(a).not.toHaveProperty("unitPrice");
  });

  it("倉庫を絞ると、その倉庫の在庫と引当だけを数える(旧方式の引当は倉庫が分からないため足さない)", async () => {
    await seedStock();
    const { body } = await getJson("/stock?warehouseId=WH1");
    const a = body.rows.find((r: any) => r.itemId === "ITEM-A");
    expect(a).toMatchObject({ stockQuantity: 10, reservedQuantity: 4, availableQuantity: 6 });
    // 品目Bは WH2 にだけ在庫があり、WH1 の絞り込みからは外れる
    expect(body.rows.map((r: any) => r.itemId)).not.toContain("ITEM-B");
  });

  it("staleDays: N 日以上動いていない品目だけ。一度も動いていない品目は含める", async () => {
    await seedStock();
    const { body } = await getJson("/stock?staleDays=30");
    // 品目A(100日前)と品目C(履歴なし)。品目B(今日動いた)は外れる
    expect(body.rows.map((r: any) => r.itemId)).toEqual(["ITEM-A", "ITEM-C"]);
    const c = body.rows.find((r: any) => r.itemId === "ITEM-C");
    expect(c).toMatchObject({ lastMovedAt: null, daysSinceLastMove: null });
  });

  it("staleDays の範囲外・整数でない値は 400", async () => {
    expect((await getJson("/stock?staleDays=-1")).res.status).toBe(400);
    expect((await getJson("/stock?staleDays=1.5")).res.status).toBe(400);
  });
});


// ---- 在庫金額(評価単価) ----

async function seedValuation() {
  await db.insert(schema.stocks).values([
    // 品目A: 良品 10(破損 3 は数えない)
    { id: "VST-A1", itemId: "ITEM-A", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 10, updatedAt: now },
    { id: "VST-A2", itemId: "ITEM-A", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "DAMAGED", quantity: 3, updatedAt: now },
    // 品目B: 仕入が一度も無い → 単価不明
    { id: "VST-B1", itemId: "ITEM-B", warehouseId: "WH2", locationId: "LOC2", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 3, updatedAt: now },
    // 品目C
    { id: "VST-C1", itemId: "ITEM-C", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 4, updatedAt: now },
    // 品目P: 仕入と返品の数量が同じ → 総平均法は純数量 0 で単価不明
    { id: "VST-P1", itemId: "ITEM-P", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 5, updatedAt: now },
    // 品目Q: 100 円 ÷ 3 個 = 33.33 円(四捨五入の確認)
    { id: "VST-Q1", itemId: "ITEM-Q", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 3, updatedAt: now },
    // 品目R: 仕入の純額が負(仕入 100 − 返品 300)→ 総平均法は単価不明(マイナスの単価にしない)
    { id: "VST-R1", itemId: "ITEM-R", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 2, updatedAt: now },
    // 品目N: 在庫は 0 で仕入も無い → 単価不明だが、在庫が無いので単価不明の件数には数えない
    { id: "VST-N1", itemId: "ITEM-N", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 0, updatedAt: now },
  ]);

  const pr = (id: string, documentType: string, recognitionDate: string, status = "APPROVED", createdAt = now) => ({
    id,
    partnerId: "P-1",
    recognitionDate: jst(recognitionDate),
    status,
    documentType,
    totalAmount: 0,
    taxAmount: 0,
    createdBy: "EMP001",
    createdAt,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  // 1件ずつ入れる(一度に入れると D1 の変数の上限を超えるため)
  for (const row of [
    pr("PR-A1", "PURCHASE", "2026-11-01"),
    pr("PR-A2", "PURCHASE", "2026-11-20"),
    // 同じ仕入日の2件目。作成日時が後の方が最新
    pr("PR-A3", "PURCHASE", "2026-11-20", "APPROVED", new Date(now.getTime() + 60000)),
    // 期間より前(総平均法の期間外)
    pr("PR-A-OLD", "PURCHASE", "2026-10-31"),
    // 今日より後(最終仕入原価法では使わない)・期間より後(総平均法では使わない)
    pr("PR-A-FUTURE", "PURCHASE", "2999-01-01"),
    // 下書き(承認されていない)
    pr("PR-A-DRAFT", "PURCHASE", "2026-12-01", "DRAFT"),
    // 返品(仕入ではない。最終仕入原価法の単価には使わず、総平均法では純額から差し引く)
    pr("PR-A-RET", "RETURN", "2026-11-25"),
    pr("PR-C1", "PURCHASE", "2026-11-05"),
    pr("PR-C2", "PURCHASE", "2026-11-30"),
    pr("PR-C3", "PURCHASE", "2999-01-01"),
    pr("PR-P1", "PURCHASE", "2026-11-10"),
    pr("PR-P2", "RETURN", "2026-11-11"),
    pr("PR-Q1", "PURCHASE", "2026-11-02"),
    pr("PR-R1", "PURCHASE", "2026-11-03"),
    pr("PR-R2", "RETURN", "2026-11-04"),
  ]) {
    await db.insert(schema.purchaseRecognitions).values(row);
  }
  const line = (id: string, purchaseRecognitionId: string, itemId: string, quantity: number, unitPrice: number, amount: number) => ({
    id,
    purchaseRecognitionId,
    itemId,
    itemName: itemId,
    quantity,
    unitPrice,
    amount,
  });
  for (const row of [
    line("PRI-A1", "PR-A1", "ITEM-A", 6, 100, 600),
    line("PRI-A2", "PR-A2", "ITEM-A", 4, 120, 480),
    line("PRI-A3", "PR-A3", "ITEM-A", 2, 130, 260),
    line("PRI-A-OLD", "PR-A-OLD", "ITEM-A", 100, 10, 1000),
    line("PRI-A-FUTURE", "PR-A-FUTURE", "ITEM-A", 1, 777, 777),
    line("PRI-A-DRAFT", "PR-A-DRAFT", "ITEM-A", 1, 999, 999),
    line("PRI-A-RET", "PR-A-RET", "ITEM-A", 2, 100, 200),
    line("PRI-C1", "PR-C1", "ITEM-C", 10, 50, 500),
    line("PRI-C2", "PR-C2", "ITEM-C", 10, 70, 700),
    line("PRI-C3", "PR-C3", "ITEM-C", 10, 999, 9999),
    line("PRI-P1", "PR-P1", "ITEM-P", 2, 100, 200),
    line("PRI-P2", "PR-P2", "ITEM-P", 2, 100, 200),
    line("PRI-Q1", "PR-Q1", "ITEM-Q", 3, 33, 100),
    line("PRI-R1", "PR-R1", "ITEM-R", 5, 20, 100),
    line("PRI-R2", "PR-R2", "ITEM-R", 1, 300, 300),
  ]) {
    await db.insert(schema.purchaseRecognitionItems).values(row);
  }
}

describe("GET /stock(評価単価・在庫金額)", () => {
  it("既定は最終仕入原価法: 今日までの最新の承認済み仕入の単価で、在庫金額と合計を出す", async () => {
    await seedValuation();
    const { res, body } = await getJson("/stock");
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ valuation: "lastPurchase", from: null, to: null });
    expect(body.rows.map((r: any) => r.itemId)).toEqual(["ITEM-A", "ITEM-B", "ITEM-C", "ITEM-N", "ITEM-P", "ITEM-Q", "ITEM-R"]);

    // 品目A: 同日の仕入は作成日時が後の PR-A3(130円)。返品・下書き・今日より後の仕入は使わない
    expect(body.rows.find((r: any) => r.itemId === "ITEM-A")).toMatchObject({ unitCost: 130, stockValue: 1300, stockQuantity: 10 });
    // 品目B: 仕入が無い → 単価・在庫金額とも null
    expect(body.rows.find((r: any) => r.itemId === "ITEM-B")).toMatchObject({ unitCost: null, stockValue: null });
    // 品目C: 期末の仕入(11-30・70円)が最新。2999 年の仕入は使わない
    expect(body.rows.find((r: any) => r.itemId === "ITEM-C")).toMatchObject({ unitCost: 70, stockValue: 280 });
    // 品目P: 返品は単価に使わず、仕入の 100 円
    expect(body.rows.find((r: any) => r.itemId === "ITEM-P")).toMatchObject({ unitCost: 100, stockValue: 500 });
    // 品目Q: 単価 33 円 × 3 = 99 円
    expect(body.rows.find((r: any) => r.itemId === "ITEM-Q")).toMatchObject({ unitCost: 33, stockValue: 99 });
    // 品目R: 単価 20 円 × 2 = 40 円(返品は単価に使わない)
    expect(body.rows.find((r: any) => r.itemId === "ITEM-R")).toMatchObject({ unitCost: 20, stockValue: 40 });
    // 品目N: 在庫 0 で仕入も無い → 単価不明
    expect(body.rows.find((r: any) => r.itemId === "ITEM-N")).toMatchObject({ unitCost: null, stockValue: null });

    // 合計は単価が分かる品目だけ(1300 + 280 + 500 + 99 + 40 = 2219)。単価不明は在庫のある B の 1 件(N は在庫 0 のため数えない)
    expect(body.totalStockValue).toBe(2219);
    expect(body.unknownCostCount).toBe(1);
  });

  it("最終仕入原価法: 通常の仕入の中の値引の行(金額が負)は、単価に使わない(BUG-145)", async () => {
    // 同じ仕入の中で、値引の行が並び順の最後(sort_order が大きい)。値引の行の単価(50円)ではなく、仕入の単価(100円)を使う
    await db.insert(schema.stocks).values({
      id: "VST-N2", itemId: "ITEM-N", warehouseId: "WH1", locationId: "LOC1", accountCode: "ACC1", qualityStatus: "NORMAL", quantity: 6, updatedAt: now,
    });
    await db.insert(schema.purchaseRecognitions).values({
      id: "PR-N1",
      partnerId: "P-1",
      recognitionDate: jst("2026-11-15"),
      status: "APPROVED",
      documentType: "PURCHASE",
      totalAmount: 0,
      taxAmount: 0,
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    await db.insert(schema.purchaseRecognitionItems).values([
      { id: "PRI-N1", purchaseRecognitionId: "PR-N1", itemId: "ITEM-N", itemName: "ITEM-N", quantity: 6, unitPrice: 100, amount: 600, sortOrder: 0 },
      { id: "PRI-N2", purchaseRecognitionId: "PR-N1", itemId: "ITEM-N", itemName: "ITEM-N", quantity: 1, unitPrice: 50, amount: -50, sortOrder: 5 },
    ]);
    const { body } = await getJson("/stock");
    expect(body.rows.find((r: any) => r.itemId === "ITEM-N")).toMatchObject({ unitCost: 100, stockValue: 600 });
  });

  it("valuation=lastPurchase の指定は既定と同じ結果", async () => {
    await seedValuation();
    const explicit = await getJson("/stock?valuation=lastPurchase");
    const implicit = await getJson("/stock");
    expect(explicit.body).toEqual(implicit.body);
  });

  it("総平均法: 期間の承認済み仕入の純額(仕入 − 返品)÷ 純数量。期間外・下書き・未来の仕入は含めない", async () => {
    await seedValuation();
    const { res, body } = await getJson("/stock?valuation=totalAverage&from=2026-11-01&to=2026-11-30");
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ valuation: "totalAverage", from: "2026-11-01", to: "2026-11-30" });

    // 品目A: 仕入 600+480+260 = 1340、返品 200 → 純額 1140。純数量 12 − 2 = 10。単価 114 円
    expect(body.rows.find((r: any) => r.itemId === "ITEM-A")).toMatchObject({ unitCost: 114, stockValue: 1140 });
    // 品目C: (500 + 700) ÷ 20 = 60 円。2999 年の仕入は期間外
    expect(body.rows.find((r: any) => r.itemId === "ITEM-C")).toMatchObject({ unitCost: 60, stockValue: 240 });
    // 品目Q: 100 ÷ 3 = 33.33 円(単価は小数第2位まで)。在庫金額は 3 × 33.33 = 99.99 → 100 円に四捨五入
    expect(body.rows.find((r: any) => r.itemId === "ITEM-Q")).toMatchObject({ unitCost: 33.33, stockValue: 100 });

    // 合計: 1140 + 240 + 100 = 1480。単価不明は在庫のある B・P・R の 3 件(N は在庫 0 なので数えない)
    expect(body.totalStockValue).toBe(1480);
    expect(body.unknownCostCount).toBe(3);
  });

  it("総平均法: 純数量が 0 以下、または純額が負の品目は単価不明(マイナスの単価にしない)", async () => {
    await seedValuation();
    const { body } = await getJson("/stock?valuation=totalAverage&from=2026-11-01&to=2026-11-30");
    // 品目P: 純数量 0
    expect(body.rows.find((r: any) => r.itemId === "ITEM-P")).toMatchObject({ unitCost: null, stockValue: null });
    // 品目R: 純額 100 − 300 = −200(純数量は 4 でプラス)→ 単価不明
    expect(body.rows.find((r: any) => r.itemId === "ITEM-R")).toMatchObject({ unitCost: null, stockValue: null });
    // 最終仕入原価法では、同じ品目も単価が分かる
    const lastPurchase = await getJson("/stock");
    expect(lastPurchase.body.rows.find((r: any) => r.itemId === "ITEM-P")).toMatchObject({ unitCost: 100, stockValue: 500 });
    expect(lastPurchase.body.rows.find((r: any) => r.itemId === "ITEM-R")).toMatchObject({ unitCost: 20, stockValue: 40 });
  });

  it("総平均法は期間の終わりの日の仕入を含む", async () => {
    await seedValuation();
    // 期間を 11-30 だけにすると、品目C は 11-30 の仕入(700 ÷ 10 = 70 円)だけになる
    const { body } = await getJson("/stock?valuation=totalAverage&from=2026-11-30&to=2026-11-30");
    expect(body.rows.find((r: any) => r.itemId === "ITEM-C")).toMatchObject({ unitCost: 70, stockValue: 280 });
    // 期間に仕入の無い品目A(11-01〜11-20 の仕入は外れる)は単価不明
    expect(body.rows.find((r: any) => r.itemId === "ITEM-A")).toMatchObject({ unitCost: null, stockValue: null });
  });

  it("倉庫で絞ると、在庫数量と在庫金額もその倉庫の分だけ(B は WH2 なので外れる)", async () => {
    await seedValuation();
    const { body } = await getJson("/stock?warehouseId=WH1");
    expect(body.rows.map((r: any) => r.itemId)).toEqual(["ITEM-A", "ITEM-C", "ITEM-N", "ITEM-P", "ITEM-Q", "ITEM-R"]);
    expect(body.totalStockValue).toBe(2219);
    expect(body.unknownCostCount).toBe(0);
  });

  it("総平均法は期間が無い・期間の順序が逆・評価の方法が不正なら 400", async () => {
    expect((await getJson("/stock?valuation=totalAverage")).res.status).toBe(400);
    expect((await getJson("/stock?valuation=totalAverage&from=2026-11-01")).res.status).toBe(400);
    expect((await getJson("/stock?valuation=totalAverage&from=2026-11-30&to=2026-11-01")).res.status).toBe(400);
    expect((await getJson("/stock?valuation=fifo")).res.status).toBe(400);
  });

  it("仕入が無い時は、行が無くても合計は 0", async () => {
    const { body } = await getJson("/stock?valuation=totalAverage&from=2026-11-01&to=2026-11-30");
    expect(body).toMatchObject({ rows: [], totalStockValue: 0, unknownCostCount: 0 });
  });
});

// ---- 総平均法の値引・月別総平均法(在庫の評価) ----

describe("在庫の評価: 値引の数量・月別総平均法", () => {
  async function seedDiscountAndStock() {
    await db.insert(schema.stocks).values({
      id: "MV-A1",
      itemId: "ITEM-A",
      warehouseId: "WH1",
      locationId: "LOC1",
      accountCode: "ACC1",
      qualityStatus: "NORMAL",
      quantity: 10,
      updatedAt: now,
    });
    await db.insert(schema.purchaseRecognitions).values([
      { id: "MV-PR-1", partnerId: "P-1", recognitionDate: jst("2026-11-05"), status: "APPROVED", documentType: "PURCHASE", totalAmount: 0, taxAmount: 0, ...audit },
      { id: "MV-PR-2", partnerId: "P-1", recognitionDate: jst("2026-11-10"), status: "APPROVED", documentType: "DISCOUNT", totalAmount: 0, taxAmount: 0, ...audit },
    ]);
    await db.insert(schema.purchaseRecognitionItems).values([
      // 仕入 10 個 × 100 円 = 1000 円
      { id: "MV-PRI-1", purchaseRecognitionId: "MV-PR-1", itemId: "ITEM-A", quantity: 10, unitPrice: 100, amount: 1000, sortOrder: 1 },
      // 値引: 数量 4 は動かさない。金額 200 円だけ減らす(数量を引くと 6 になり単価がずれる)
      { id: "MV-PRI-2", purchaseRecognitionId: "MV-PR-2", itemId: "ITEM-A", quantity: 4, unitPrice: 50, amount: 200, sortOrder: 1 },
    ]);
  }

  it("総平均法: 値引(DISCOUNT)の数量は純数量に入らない(金額だけ減る)", async () => {
    await seedDiscountAndStock();
    const { body } = await getJson("/stock?valuation=totalAverage&from=2026-11-01&to=2026-11-30");
    // (1000 − 200) ÷ 10 = 80 円(数量を引くと 800 ÷ 6 = 133.33 になってしまう)
    expect(body.rows.find((r: any) => r.itemId === "ITEM-A")).toMatchObject({ unitCost: 80, stockValue: 800 });
  });

  it("月別総平均法: 締めた月が無ければ単価は分からず、その案内を返す", async () => {
    await seedDiscountAndStock();
    const { res, body } = await getJson("/stock?valuation=monthlyAverage");
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ valuation: "monthlyAverage", from: null, to: null, costMonth: null, totalStockValue: 0, unknownCostCount: 1 });
    expect(body.message).toContain("締め");
    expect(body.rows.find((r: any) => r.itemId === "ITEM-A")).toMatchObject({ unitCost: null, stockValue: null });
  });

  it("月別総平均法: 最後に締めた月の単価を使う(在庫金額 = 在庫数量 × その単価)", async () => {
    await seedDiscountAndStock();
    await db.insert(schema.inventoryCostClosings).values([
      { month: "2026-09", closedBy: "EMP001", closedAt: now },
      { month: "2026-10", closedBy: "EMP001", closedAt: now },
    ]);
    await db.insert(schema.itemMonthlyCosts).values([
      { month: "2026-09", itemId: "ITEM-A", unitCost: 70, calculatedAt: now },
      { month: "2026-10", itemId: "ITEM-A", unitCost: 85, calculatedAt: now },
    ]);
    const { body } = await getJson("/stock?valuation=monthlyAverage");
    expect(body).toMatchObject({ valuation: "monthlyAverage", costMonth: "2026-10", message: null, totalStockValue: 850, unknownCostCount: 0 });
    expect(body.rows.find((r: any) => r.itemId === "ITEM-A")).toMatchObject({ unitCost: 85, stockValue: 850 });
  });
});

// ---- ABC分析 ----

async function seedAbc() {
  const invoice = (id: string, partnerId: string, documentType: string, status = "APPROVED", invoiceDate = "2026-11-15") => ({
    id,
    partnerId,
    invoiceDate: jst(invoiceDate),
    status,
    documentType,
    totalAmount: 0,
    taxAmount: 0,
    ...audit,
  });
  await db.insert(schema.salesInvoices).values([
    invoice("INV-1", "P-1", "SALE"),
    invoice("INV-2", "P-1", "RETURN"),
    invoice("INV-3", "P-2", "DISCOUNT"),
    invoice("INV-4", "P-2", "SALE"),
    invoice("INV-DRAFT", "P-1", "SALE", "DRAFT"),
    invoice("INV-OLD", "P-1", "SALE", "APPROVED", "2026-10-31"),
  ]);
  const line = (id: string, salesInvoiceId: string, itemId: string | null, amount: number) => ({
    id,
    salesInvoiceId,
    itemId,
    itemName: itemId ?? "直接入力",
    quantity: 1,
    unitPrice: amount,
    amount,
  });
  await db.insert(schema.salesInvoiceItems).values([
    // 品目P: 売上 700
    line("L-P1", "INV-1", "ITEM-P", 700),
    // 品目Q: 売上 300 − 返品 100 = 純 200
    line("L-Q1", "INV-1", "ITEM-Q", 300),
    line("L-Q2", "INV-2", "ITEM-Q", 100),
    // 品目R: 売上 100
    line("L-R1", "INV-4", "ITEM-R", 100),
    // 品目N: 売上 1000 − 返品 1000 = 純 0(C の末尾)
    line("L-N1", "INV-1", "ITEM-N", 1000),
    line("L-N2", "INV-2", "ITEM-N", 1000),
    // 品目マスタに無い明細(集計の対象外として別に返す)
    line("L-NULL", "INV-4", null, 250),
    // 下書き・期間外は数えない
    line("L-DRAFT", "INV-DRAFT", "ITEM-P", 9999),
    line("L-OLD", "INV-OLD", "ITEM-P", 9999),
  ]);
}

describe("GET /abc(ABC分析)", () => {
  it("純売上(返品・値引を差し引く)の多い順に並べ、累積比率で A・B・C に分ける", async () => {
    await seedAbc();
    const { res, body } = await getJson("/abc?from=2026-11-01&to=2026-11-30");
    expect(res.status).toBe(200);
    // 純売上: P=700, Q=200, R=100, N=0。プラスの合計 = 1000
    expect(body.rows.map((r: any) => r.itemId)).toEqual(["ITEM-P", "ITEM-Q", "ITEM-R", "ITEM-N"]);
    expect(body.rows.map((r: any) => r.rank)).toEqual([1, 2, 3, 4]);
    expect(body.rows.map((r: any) => r.classification)).toEqual(["A", "B", "C", "C"]);
    // 純売上が 0 以下の品目は累積が増えず、最後の累積比率(100%)のまま並ぶ
    expect(body.rows.map((r: any) => r.cumulativeShare)).toEqual([0.7, 0.9, 1, 1]);
    expect(body.positiveNetTotal).toBe(1000);

    const q = body.rows.find((r: any) => r.itemId === "ITEM-Q");
    expect(q).toMatchObject({ saleAmount: 300, returnAmount: 100, discountAmount: 0, correctionAmount: 0, netAmount: 200 });
    expect(body.rows.find((r: any) => r.itemId === "ITEM-N")).toMatchObject({ netAmount: 0, classification: "C" });
  });

  it("値引(DISCOUNT)は純売上から差し引く。品目が無い明細は対象外として件数と金額を返す", async () => {
    await seedAbc();
    await db.insert(schema.salesInvoiceItems).values({
      id: "L-P-DISC",
      salesInvoiceId: "INV-3",
      itemId: "ITEM-P",
      itemName: "品目P",
      quantity: 1,
      unitPrice: 50,
      amount: 50,
    });
    const { body } = await getJson("/abc?from=2026-11-01&to=2026-11-30");
    const p = body.rows.find((r: any) => r.itemId === "ITEM-P");
    expect(p).toMatchObject({ saleAmount: 700, discountAmount: 50, netAmount: 650 });
    // 品目が無い明細は 250 円・1件(下書き・期間外は含まない)
    expect(body.unassignedAmount).toBe(250);
    expect(body.unassignedCount).toBe(1);
  });

  it("期間は日付の範囲(終わりの日を含む)で絞る", async () => {
    await seedAbc();
    const { body } = await getJson("/abc?from=2026-10-31&to=2026-10-31");
    expect(body.rows.map((r: any) => r.itemId)).toEqual(["ITEM-P"]);
    expect(body.rows[0].netAmount).toBe(9999);
  });

  it("期間の終わりが始めより前なら 400", async () => {
    expect((await getJson("/abc?from=2026-11-30&to=2026-11-01")).res.status).toBe(400);
  });

  it("日付の形式が不正なら 400", async () => {
    expect((await getJson("/abc?from=2026-13-01&to=2026-11-30")).res.status).toBe(400);
    expect((await getJson("/abc?to=2026-11-30")).res.status).toBe(400);
  });
});

// ---- 権限 ----

describe("権限(analytics_inventory の閲覧)", () => {
  it("ログインしていなければ 401", async () => {
    const res = await request("/backlog", undefined, analyticsInventoryRouterBase);
    expect(res.status).toBe(401);
  });

  it("画面の閲覧の権限が無ければ 403(4つの API とも)", async () => {
    // 権限の無いロール(general_user の権限を空にする)のユーザーとして呼ぶ
    await env.KV_PERMISSIONS.put("role_permissions:general_user", JSON.stringify([]));
    const noPermission = {
      request: (input: string, init: RequestInit = {}, e?: unknown, ctx?: ExecutionContext) =>
        sessionCookieOf("user-noperm").then((cookie) => {
          const headers = new Headers(init.headers);
          headers.set("Cookie", cookie);
          return analyticsInventoryRouterBase.request(input, { ...init, headers }, e as Env, ctx);
        }),
    };
    for (const path of ["/backlog", "/purchase-backlog", "/stock", "/abc?from=2026-11-01&to=2026-11-30"]) {
      const res = await request(path, undefined, noPermission);
      expect(res.status, path).toBe(403);
    }
  });

  it("閲覧の権限があれば 200", async () => {
    const res = await request("/stock");
    expect(res.status).toBe(200);
  });
});

describe("在庫の評価: 伝票の符号の決め方(総平均法)", () => {
  it("通常仕入の負の金額の行は数量 0、返品・訂正は −ABS、値引は金額だけ −ABS(保存値の符号に左右されない)", async () => {
    await db.insert(schema.stocks).values({
      id: "SIGN-A1",
      itemId: "ITEM-A",
      warehouseId: "WH1",
      locationId: "LOC1",
      accountCode: "ACC1",
      qualityStatus: "NORMAL",
      quantity: 10,
      updatedAt: now,
    });
    const docs = [
      { id: "SIGN-PR-1", type: "PURCHASE", lines: [{ q: 10, a: 1000 }, { q: 1, a: -100 }] }, // 通常: 数量 10(負の金額の行は 0)・金額 900
      { id: "SIGN-PR-2", type: "RETURN", lines: [{ q: 2, a: 200 }] }, // 返品(保存値 +): 数量 −2・金額 −200
      { id: "SIGN-PR-3", type: "RETURN", lines: [{ q: -1, a: -50 }] }, // 返品(保存値 −): 数量 −1・金額 −50
      { id: "SIGN-PR-4", type: "DISCOUNT", lines: [{ q: 3, a: 60 }] }, // 値引(保存値 +): 金額 −60・数量 0
      { id: "SIGN-PR-5", type: "DISCOUNT", lines: [{ q: 2, a: -40 }] }, // 値引(保存値 −): 金額 −40・数量 0
      { id: "SIGN-PR-6", type: "CORRECTION", lines: [{ q: -1, a: -30 }] }, // 訂正(保存値 −): 数量 −1・金額 −30
      { id: "SIGN-PR-7", type: "CORRECTION", lines: [{ q: 1, a: 20 }] }, // 訂正(保存値 +): 数量 −1・金額 −20
    ];
    await db.insert(schema.purchaseRecognitions).values(
      docs.map((d) => ({ id: d.id, partnerId: "P-1", recognitionDate: jst("2026-11-05"), status: "APPROVED", documentType: d.type, totalAmount: 0, taxAmount: 0, ...audit })),
    );
    await db.insert(schema.purchaseRecognitionItems).values(
      docs.flatMap((d) =>
        d.lines.map((l, i) => ({
          id: `${d.id}-L${i + 1}`,
          purchaseRecognitionId: d.id,
          itemId: "ITEM-A",
          itemName: "品目A",
          quantity: l.q,
          unitPrice: 100,
          amount: l.a,
          sortOrder: i + 1,
        })),
      ),
    );
    // 純額 = 1000 − 100 − 200 − 50 − 60 − 40 − 30 − 20 = 500。純数量 = 10 + 0 − 2 − 1 + 0 + 0 − 1 − 1 = 5。単価 = 100
    // (負の金額の行を数量に入れると 4 → 単価 125 になるため、この値で確かめる)
    const { body } = await getJson("/stock?valuation=totalAverage&from=2026-11-01&to=2026-11-30");
    expect(body.rows.find((r: any) => r.itemId === "ITEM-A")).toMatchObject({ unitCost: 100, stockValue: 1000 });
  });
});
