import { describe, it, expect, beforeEach } from "vitest";
import { inventoryCostClosingRouter } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import * as schema from "../../../db/schema";
import {
  addStockMove,
  clearInventoryCostTables,
  db,
  monthRows,
  postJson,
  seedMasters,
  seedPurchase,
  send,
} from "../../../../test/support/inventory-cost-closing";

// 月別総平均法の計算(SQL)・締め・締め直しの順序。締めの計算は月の行(item_monthly_costs)を見て確かめる

const router = asUserWithScreenPermissions(inventoryCostClosingRouter, ["accounting_inventory_cost_closing"]);

async function close(month: string) {
  const res = await send(router, "/close", postJson({ month }));
  return { res, body: (await res.json()) as any };
}

async function reclose(fromMonth: string) {
  const res = await send(router, "/reclose", postJson({ fromMonth }));
  return { res, body: (await res.json()) as any };
}

async function uploadOpeningCsv(csv: string) {
  const form = new FormData();
  form.append("file", new File([csv], "opening.csv", { type: "text/csv" }));
  return send(router, "/opening-costs/bulk-register", { method: "POST", body: form });
}

/** 行を品目ごとに引けるようにする */
async function byItem(month: string) {
  const rows = await monthRows(month);
  return Object.fromEntries(rows.map((r) => [r.itemId, r]));
}

beforeEach(async () => {
  await clearInventoryCostTables();
  await seedMasters();
});

/**
 * 2025年10月・11月の共通の仕込み(前月末=9月末の在庫と、10月・11月の在庫の動きと仕入)
 * - A: 9/15 在庫 +10、9/20 仕入 5@200(期首の自動計算の単価 200)。10/5 仕入 10@300・返品 2@300・値引 1@100(数量は動かさない)
 *      10/5 在庫 +10、10/10 返品 −2、10/25 出庫 −5 → 10月末の在庫 13
 * - B: 10/5 仕入 5@100、在庫 +5 → 10/25 出庫 −5。10月末 0
 * - D: 9/1 在庫 +4(期首)。10/3 仕入 2@500 → 期首の自動計算は10月の平均単価 500
 * - E: 9/2 在庫 +3(CSV で期首の単価 400 を入れる)
 * - 11月: A 仕入 7@300(在庫 +7)・出庫 −3 → 11月末 17。B は動きなし。G は10月に仕入 1@100 → 11月に値引 300(数量 0)
 */
async function seedScenario() {
  await addStockMove("S-A-1", "ITEM-A", 10, jst("2025-09-15"));
  await addStockMove("S-D-1", "ITEM-D", 4, jst("2025-09-01"));
  await addStockMove("S-E-1", "ITEM-E", 3, jst("2025-09-02"));
  await seedPurchase("PR-SEP-A", jst("2025-09-20"), "PURCHASE", [{ itemId: "ITEM-A", quantity: 5, unitPrice: 200 }]);
  await seedPurchase("PR-SEP-E", jst("2025-09-21"), "PURCHASE", [{ itemId: "ITEM-E", quantity: 1, unitPrice: 300 }]);
  await addStockMove("S-A-2", "ITEM-A", 10, jst("2025-10-05"));
  await seedPurchase("PR-OCT-A", jst("2025-10-05"), "PURCHASE", [{ itemId: "ITEM-A", quantity: 10, unitPrice: 300 }]);
  await addStockMove("S-A-3", "ITEM-A", -2, jst("2025-10-10"));
  await seedPurchase("PR-OCT-A-RET", jst("2025-10-10"), "RETURN", [{ itemId: "ITEM-A", quantity: 2, unitPrice: 300 }]);
  await seedPurchase("PR-OCT-A-DISC", jst("2025-10-20"), "DISCOUNT", [{ itemId: "ITEM-A", quantity: 1, unitPrice: 100 }]);
  await addStockMove("S-A-4", "ITEM-A", -5, jst("2025-10-25"));
  await addStockMove("S-B-1", "ITEM-B", 5, jst("2025-10-05"));
  await seedPurchase("PR-OCT-B", jst("2025-10-05"), "PURCHASE", [{ itemId: "ITEM-B", quantity: 5, unitPrice: 100 }]);
  await addStockMove("S-B-2", "ITEM-B", -5, jst("2025-10-25"));
  await addStockMove("S-D-2", "ITEM-D", 2, jst("2025-10-03"));
  await seedPurchase("PR-OCT-D", jst("2025-10-03"), "PURCHASE", [{ itemId: "ITEM-D", quantity: 2, unitPrice: 500 }]);
  // 10月の G: 仕入 1@100(在庫 +1)
  await addStockMove("S-G-1", "ITEM-G", 1, jst("2025-10-04"));
  await seedPurchase("PR-OCT-G", jst("2025-10-04"), "PURCHASE", [{ itemId: "ITEM-G", quantity: 1, unitPrice: 100 }]);
  // 11月
  await addStockMove("S-A-5", "ITEM-A", 7, jst("2025-11-03"));
  await seedPurchase("PR-NOV-A", jst("2025-11-03"), "PURCHASE", [{ itemId: "ITEM-A", quantity: 7, unitPrice: 300 }]);
  await addStockMove("S-A-6", "ITEM-A", -3, jst("2025-11-15"));
  await seedPurchase("PR-NOV-G-DISC", jst("2025-11-20"), "DISCOUNT", [{ itemId: "ITEM-G", quantity: 1, unitPrice: 300 }]);
}

function jst(ymd: string) {
  return new Date(`${ymd}T00:00:00+09:00`);
}

describe("月別総平均法の計算(SQL)", () => {
  beforeEach(async () => {
    // G は品目マスタに必要
    await db.insert(schema.items).values({
      id: "ITEM-G",
      name: "品目G",
      baseUnitCode: "PCS",
      isPurchased: true,
      createdBy: "EMP001",
      createdAt: new Date(),
      updatedBy: "EMP001",
      updatedAt: new Date(),
    });
  });

  it("最初の締め: CSV の期首の単価を使い、平均単価・金額・期末の数量(在庫の動き)を計算する", async () => {
    await seedScenario();
    const csv = await uploadOpeningCsv("itemId,unitCost\nITEM-E,400\n");
    expect(csv.status).toBe(200);

    const oct = await close("2025-10");
    expect(oct.res.status).toBe(200);
    expect(oct.body).toMatchObject({ success: true, processedMonths: ["2025-10"], nextMonth: null, done: true });

    const rows = await byItem("2025-10");
    // A: 期首 10@200(自動計算)=2000、仕入 数量 10−2=8、金額 3000−600−100=2300(値引は金額だけ)
    expect(rows["ITEM-A"]).toMatchObject({
      openingQuantity: 10,
      openingValue: 2000,
      purchaseQuantity: 8,
      purchaseValue: 2300,
      closingQuantity: 13,
      unitCost: 238.89,
      closingValue: 3106,
    });
    // 値引(DISCOUNT)は数量を動かさない: 仕入の数量は 10−2 のみ
    expect(rows["ITEM-A"].purchaseQuantity).toBe(8);
    // B: 期首は 0。仕入 5@100 → 単価 100。期末 0
    expect(rows["ITEM-B"]).toMatchObject({ openingQuantity: 0, openingValue: 0, purchaseQuantity: 5, purchaseValue: 500, closingQuantity: 0, unitCost: 100, closingValue: 0 });
    // D: 期首 4(9/1 の在庫)・単価は10月の平均 500(前の仕入が無いため)。期首 2000、仕入 1000、期末 6
    expect(rows["ITEM-D"]).toMatchObject({ openingQuantity: 4, openingValue: 2000, purchaseValue: 1000, closingQuantity: 6, unitCost: 500, closingValue: 3000 });
    // E: CSV の単価 400 を使う(自動の 300 は使わない)
    expect(rows["ITEM-E"]).toMatchObject({ openingQuantity: 3, openingValue: 1200, purchaseQuantity: 0, closingQuantity: 3, unitCost: 400, closingValue: 1200 });
  });

  it("期首の自動計算は、最後の承認済みの仕入の単価を item_opening_costs に AUTO で残し、CSV の行は上書きしない", async () => {
    await seedScenario();
    await uploadOpeningCsv("itemId,unitCost\nITEM-E,400\n");
    await close("2025-10");

    const opening = await db.select().from(schema.itemOpeningCosts);
    const byId = Object.fromEntries(opening.map((o) => [o.itemId, o]));
    expect(byId["ITEM-A"]).toMatchObject({ unitCost: 200, source: "AUTO" });
    expect(byId["ITEM-D"]).toMatchObject({ unitCost: 500, source: "AUTO" });
    expect(byId["ITEM-E"]).toMatchObject({ unitCost: 400, source: "CSV" });
    // 期首の在庫が 0 の品目(B)は期首の単価を作らない
    expect(byId["ITEM-B"]).toBeUndefined();
  });

  it("期首の自動計算: 最後の仕入の伝票の最後の行が値引(金額が負)なら、その値引の行ではなく通常の行の単価を使う(BUG-154)", async () => {
    await addStockMove("S-B-OPEN", "ITEM-B", 2, jst("2025-09-10"));
    await seedPurchase("PR-DISC-LAST", jst("2025-09-20"), "PURCHASE", [
      { itemId: "ITEM-B", quantity: 3, unitPrice: 250, amount: 750 },
      // 同じ伝票の最後の行(sort_order が大きい)は値引。単価 50 は使わない
      { itemId: "ITEM-B", quantity: 1, unitPrice: 50, amount: -50 },
    ]);
    await close("2025-10");

    const opening = await db.select().from(schema.itemOpeningCosts);
    expect(opening.find((o) => o.itemId === "ITEM-B")).toMatchObject({ unitCost: 250, source: "AUTO" });
  });

  it("期首の自動計算: 締める月より前の仕入が値引の行だけなら、通常の行は無いものとして、その月の仕入の平均単価を使う(BUG-154)", async () => {
    await addStockMove("S-A-OPEN2", "ITEM-A", 10, jst("2025-09-15"));
    await seedPurchase("PR-DISC-ONLY", jst("2025-09-20"), "PURCHASE", [
      { itemId: "ITEM-A", quantity: 1, unitPrice: 100, amount: -100 },
    ]);
    await seedPurchase("PR-OCT-AVG", jst("2025-10-05"), "PURCHASE", [{ itemId: "ITEM-A", quantity: 10, unitPrice: 300, amount: 3000 }]);
    await close("2025-10");

    const opening = await db.select().from(schema.itemOpeningCosts);
    expect(opening.find((o) => o.itemId === "ITEM-A")).toMatchObject({ unitCost: 300, source: "AUTO" });
  });

  it("2か月目は前月の締めの数量・金額を期首にし、単価は(期首 + 仕入)÷(期首数量 + 仕入数量)、期末は在庫の動きで数える", async () => {
    await seedScenario();
    await uploadOpeningCsv("itemId,unitCost\nITEM-E,400\n");
    await close("2025-10");
    const nov = await close("2025-11");
    expect(nov.res.status).toBe(200);

    const rows = await byItem("2025-11");
    // A: 期首は10月の締め(13@3106)。仕入 7@300=2100。単価 (3106+2100)/(13+7)=260.3。期末 17 → 4425
    expect(rows["ITEM-A"]).toMatchObject({
      openingQuantity: 13,
      openingValue: 3106,
      purchaseQuantity: 7,
      purchaseValue: 2100,
      closingQuantity: 17,
      unitCost: 260.3,
      closingValue: 4425,
    });
    // B: 期首 0・仕入 0 → 分母が 0 なので前月の単価 100 を引き継ぐ。期末 0 → 金額 0
    expect(rows["ITEM-B"]).toMatchObject({ openingQuantity: 0, purchaseQuantity: 0, unitCost: 100, closingValue: 0 });
    // G: 期首 1@100、値引 300(数量は動かさない)。分子が 100 − 300 < 0 なので前月の単価 100 を引き継ぐ
    expect(rows["ITEM-G"]).toMatchObject({ openingQuantity: 1, openingValue: 100, purchaseQuantity: 0, purchaseValue: -300, unitCost: 100, closingQuantity: 1, closingValue: 100 });
    // D: 動きなし。期首 6@3000 のまま、単価 500
    expect(rows["ITEM-D"]).toMatchObject({ openingQuantity: 6, openingValue: 3000, unitCost: 500, closingValue: 3000 });
  });

  it("締めた後の仕入の変更は、締め直しで反映される(CSV の単価の変更も締め直しで反映される)", async () => {
    await seedScenario();
    await uploadOpeningCsv("itemId,unitCost\nITEM-E,400\n");
    await close("2025-10");
    await close("2025-11");

    // CSV の単価を 500 にしても、締め直すまでは計算結果は変わらない
    await uploadOpeningCsv("itemId,unitCost\nITEM-E,500\n");
    expect((await byItem("2025-10"))["ITEM-E"].unitCost).toBe(400);

    const res = await reclose("2025-10");
    expect(res.res.status).toBe(200);
    expect(res.body).toMatchObject({ processedMonths: ["2025-10", "2025-11"], nextMonth: null, done: true });
    // E: 期首 3@500 = 1500 → 10月の単価 500・期末 1500。11月も同じ単価
    expect((await byItem("2025-10"))["ITEM-E"]).toMatchObject({ openingValue: 1500, unitCost: 500, closingValue: 1500 });
    expect((await byItem("2025-11"))["ITEM-E"]).toMatchObject({ openingValue: 1500, unitCost: 500, closingValue: 1500 });
  });

  it("伝票の符号: 通常仕入の負の金額の行は数量 0、返品・訂正は −ABS、値引は金額だけ −ABS(保存値の符号に左右されない)", async () => {
    await addStockMove("S-SIGN-OPEN", "ITEM-A", 10, jst("2025-09-15"));
    await uploadOpeningCsv("itemId,unitCost\nITEM-A,100\n");
    await addStockMove("S-SIGN-OCT", "ITEM-A", 6, jst("2025-10-15"));
    await seedPurchase("PR-SIGN-PUR", jst("2025-10-01"), "PURCHASE", [
      { itemId: "ITEM-A", quantity: 10, unitPrice: 100, amount: 1000 },
      // 通常仕入の中の値引の行(金額 −100)は数量 0
      { itemId: "ITEM-A", quantity: 1, unitPrice: 100, amount: -100 },
    ]);
    await seedPurchase("PR-SIGN-RET1", jst("2025-10-02"), "RETURN", [{ itemId: "ITEM-A", quantity: 1, unitPrice: 100, amount: 100 }]);
    await seedPurchase("PR-SIGN-RET2", jst("2025-10-03"), "RETURN", [{ itemId: "ITEM-A", quantity: -2, unitPrice: 150, amount: -300 }]);
    await seedPurchase("PR-SIGN-COR", jst("2025-10-04"), "CORRECTION", [{ itemId: "ITEM-A", quantity: -1, unitPrice: 40, amount: -40 }]);
    await seedPurchase("PR-SIGN-DISC1", jst("2025-10-05"), "DISCOUNT", [{ itemId: "ITEM-A", quantity: 3, unitPrice: 50, amount: 50 }]);
    await seedPurchase("PR-SIGN-DISC2", jst("2025-10-06"), "DISCOUNT", [{ itemId: "ITEM-A", quantity: -2, unitPrice: 15, amount: -30 }]);

    await close("2025-10");
    const row = (await byItem("2025-10"))["ITEM-A"];
    // 数量: 10 + 0 − 1 − 2 − 1 + 0 + 0 = 6。金額: 1000 − 100 − 100 − 300 − 40 − 50 − 30 = 380
    expect(row).toMatchObject({ openingQuantity: 10, openingValue: 1000, purchaseQuantity: 6, purchaseValue: 380 });
    // 単価 = (1000 + 380) ÷ (10 + 6) = 86.25。期末の数量 10 + 6 = 16 → 金額 1380
    expect(row).toMatchObject({ unitCost: 86.25, closingQuantity: 16, closingValue: 1380 });
  });

  it("締め直しは、締めた後に仕入の DISCOUNT を追加しても数量を動かさない(数量は在庫の動きだけで決まる)", async () => {
    await seedScenario();
    await uploadOpeningCsv("itemId,unitCost\nITEM-E,400\n");
    await close("2025-10");
    await seedPurchase("PR-OCT-A-DISC2", jst("2025-10-28"), "DISCOUNT", [{ itemId: "ITEM-A", quantity: 3, unitPrice: 100 }]);
    await reclose("2025-10");
    const rows = await byItem("2025-10");
    // 数量 3 の値引は数量に入らない(仕入の数量は 8 のまま)。金額だけ 100 × 3 = 300 減る
    expect(rows["ITEM-A"]).toMatchObject({ purchaseQuantity: 8, purchaseValue: 2000, closingQuantity: 13 });
  });
});
