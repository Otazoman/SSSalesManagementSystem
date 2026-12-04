import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { analyticsInventoryRouter as analyticsInventoryRouterBase } from "./index";
import { asUserWithScreenPermissions, sessionCookieOf } from "../../../../test/support/screen-permission";

// 受注残・在庫・ABC分析(GET /api/analytics/inventory/*)の集計と権限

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
    expect(body.map((r: any) => r.itemId)).toEqual(["ITEM-A", "ITEM-B", "ITEM-C"]);
    const a = body.find((r: any) => r.itemId === "ITEM-A");
    expect(a).toMatchObject({ itemName: "品目A", stockQuantity: 10, reservedQuantity: 6, availableQuantity: 4, daysSinceLastMove: 100 });
    expect(a).not.toHaveProperty("amount");
    expect(a).not.toHaveProperty("unitPrice");
  });

  it("倉庫を絞ると、その倉庫の在庫と引当だけを数える(旧方式の引当は倉庫が分からないため足さない)", async () => {
    await seedStock();
    const { body } = await getJson("/stock?warehouseId=WH1");
    const a = body.find((r: any) => r.itemId === "ITEM-A");
    expect(a).toMatchObject({ stockQuantity: 10, reservedQuantity: 4, availableQuantity: 6 });
    // 品目Bは WH2 にだけ在庫があり、WH1 の絞り込みからは外れる
    expect(body.map((r: any) => r.itemId)).not.toContain("ITEM-B");
  });

  it("staleDays: N 日以上動いていない品目だけ。一度も動いていない品目は含める", async () => {
    await seedStock();
    const { body } = await getJson("/stock?staleDays=30");
    // 品目A(100日前)と品目C(履歴なし)。品目B(今日動いた)は外れる
    expect(body.map((r: any) => r.itemId)).toEqual(["ITEM-A", "ITEM-C"]);
    const c = body.find((r: any) => r.itemId === "ITEM-C");
    expect(c).toMatchObject({ lastMovedAt: null, daysSinceLastMove: null });
  });

  it("staleDays の範囲外・整数でない値は 400", async () => {
    expect((await getJson("/stock?staleDays=-1")).res.status).toBe(400);
    expect((await getJson("/stock?staleDays=1.5")).res.status).toBe(400);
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

  it("画面の閲覧の権限が無ければ 403(3つの API とも)", async () => {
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
    for (const path of ["/backlog", "/stock", "/abc?from=2026-11-01&to=2026-11-30"]) {
      const res = await request(path, undefined, noPermission);
      expect(res.status, path).toBe(403);
    }
  });

  it("閲覧の権限があれば 200", async () => {
    const res = await request("/stock");
    expect(res.status).toBe(200);
  });
});
