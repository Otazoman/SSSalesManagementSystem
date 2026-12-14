import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { analyticsSalesRouter as analyticsSalesRouterBase } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { seedSalesFixtures } from "./sales.test-fixtures";
import { createDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";
import { auditColumns, insertEach, jst } from "../common/analytics-test-fixtures";

const router = asUserWithScreenPermissions(analyticsSalesRouterBase, ["analytics_sales"]);
const noPermissionRouter = asUserWithScreenPermissions(analyticsSalesRouterBase, []);
const db = createDb(env.DB);

beforeEach(async () => {
  await seedSalesFixtures(db);
});

async function get(path: string, target = router) {
  const ctx = createExecutionContext();
  const res = await target.request(path, { method: "GET" }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const PERIOD = "from=2026-04-01&to=2026-06-30";

describe("GET /api/analytics/sales: 権限", () => {
  it("analytics_sales の read が無いユーザーは 403", async () => {
    const res = await get(`/?${PERIOD}`, noPermissionRouter);
    expect(res.status).toBe(403);
  });
});

describe("GET /api/analytics/sales: 条件の検査", () => {
  it("from・to が無い・日付の形式が不正・実在しない日付は 400", async () => {
    expect((await get("/")).status).toBe(400);
    expect((await get("/?from=2026/04/01&to=2026-06-30")).status).toBe(400);
    expect((await get("/?from=2026-02-30&to=2026-06-30")).status).toBe(400);
  });

  it("開始日が終了日より後、groupBy が不正なら 400", async () => {
    expect((await get("/?from=2026-07-01&to=2026-06-30")).status).toBe(400);
    expect((await get(`/?${PERIOD}&groupBy=city`)).status).toBe(400);
    expect((await get(`/?${PERIOD}&compare=yes`)).status).toBe(400);
  });
});

describe("GET /api/analytics/sales: 取引先別(純額・原価・粗利・原価不明)", () => {
  it("返品・値引・訂正を純額に入れ、承認済みの期間の売上だけを数える", async () => {
    const res = await get(`/?${PERIOD}&groupBy=partner`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.groupBy).toBe("partner");
    expect(body.compare).toBe(false);
    expect(body.previousFrom).toBeNull();

    const p1 = body.rows.find((r: any) => r.key === "P-1");
    // SI-1 売上 800、SI-2 返品 −200、SI-7 訂正 −30。下書き(SI-6)・期間外(SI-8, SI-9)は入らない
    expect(p1.name).toBe("得意先A");
    expect(p1.sales).toBe(800);
    expect(p1.returns).toBe(-200);
    expect(p1.discounts).toBe(0);
    expect(p1.corrections).toBe(-30);
    expect(p1.netSales).toBe(570);
    // 原価 = 品目Aの期間平均単価 125 × 符号付き数量(4 − 1 + 0 = 3) = 375
    expect(p1.cost).toBe(375);
    expect(p1.grossProfit).toBe(195);
    expect(p1.grossMargin).toBeCloseTo(195 / 570, 6);
    expect(p1.costUnknownSales).toBe(0);
    expect(p1.costUnknownCount).toBe(0);
    expect(p1.previousNetSales).toBeNull();
    expect(p1.changeRate).toBeNull();
  });

  it("原価が分からない明細(品目が無い・期間に仕入が無い品目)は粗利から外して別に返す", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=partner`)).json()) as any;
    const p2 = body.rows.find((r: any) => r.key === "P-2");
    // SI-3 値引 −50(品目なし)、SI-4 品目B 300(仕入なし)、SI-5 品目なし 400
    expect(p2.netSales).toBe(650);
    expect(p2.cost).toBe(0);
    expect(p2.grossProfit).toBe(0);
    expect(p2.grossMargin).toBeNull();
    expect(p2.costUnknownSales).toBe(650);
    expect(p2.costUnknownCount).toBe(3);
  });

  it("合計行は全件の合計になり、粗利は原価が分かる純売上で計算する", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=partner`)).json()) as any;
    expect(body.totals.sales).toBe(1500);
    expect(body.totals.returns).toBe(-200);
    expect(body.totals.discounts).toBe(-50);
    expect(body.totals.corrections).toBe(-30);
    expect(body.totals.netSales).toBe(1220);
    expect(body.totals.cost).toBe(375);
    expect(body.totals.grossProfit).toBe(195);
    expect(body.totals.grossMargin).toBeCloseTo(195 / 570, 6);
    expect(body.totals.costUnknownSales).toBe(650);
    expect(body.totals.costUnknownCount).toBe(3);
  });
});

describe("GET /api/analytics/sales: 品目別・月別・担当者別・部門別", () => {
  it("品目別: 品目が無い明細は品目名ごとに分け、キーは null", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=item`)).json()) as any;
    const itemA = body.rows.find((r: any) => r.key === "ITEM-A");
    expect(itemA.name).toBe("品目A");
    expect(itemA.netSales).toBe(570);
    expect(itemA.cost).toBe(375);
    const nullItems = body.rows.filter((r: any) => r.key === null).map((r: any) => r.name).sort();
    expect(nullItems).toEqual(["値引", "雑品"]);
    const itemB = body.rows.find((r: any) => r.key === "ITEM-B");
    expect(itemB.costUnknownSales).toBe(300);
  });

  it("月別: 売上日(日本時間)の年月でまとめ、時系列に並べる", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=month`)).json()) as any;
    expect(body.rows.map((r: any) => r.key)).toEqual(["2026-05", "2026-06"]);
    expect(body.rows[0].netSales).toBe(1250);
    expect(body.rows[1].netSales).toBe(-30);
  });

  it("担当者別と部門別: 担当者が無い売上は(未設定)、部門は担当者の所属部門", async () => {
    const sp = (await (await get(`/?${PERIOD}&groupBy=salesPerson`)).json()) as any;
    expect(sp.rows.find((r: any) => r.key === "EMP001").name).toBe("田中");
    expect(sp.rows.find((r: any) => r.key === null).name).toBe("(未設定)");

    const dep = (await (await get(`/?${PERIOD}&groupBy=department`)).json()) as any;
    expect(dep.rows.find((r: any) => r.key === "DEP1").name).toBe("営業1部");
    expect(dep.rows.find((r: any) => r.key === null).name).toBe("(未設定)");
    expect(dep.rows.find((r: any) => r.key === "DEP1").netSales).toBe(570);
  });
});

describe("GET /api/analytics/sales: 条件(取引先・品目)と期間の境界", () => {
  it("partnerId と itemId で絞り込める", async () => {
    const byPartner = (await (await get(`/?${PERIOD}&groupBy=month&partnerId=P-2`)).json()) as any;
    expect(byPartner.totals.netSales).toBe(650);
    const byItem = (await (await get(`/?${PERIOD}&groupBy=partner&itemId=ITEM-A`)).json()) as any;
    expect(byItem.totals.netSales).toBe(570);
    expect(byItem.totals.costUnknownSales).toBe(0);
  });

  it("期間は日本時間の日付で判定する(終了日の翌日 0 時の売上は含まない)", async () => {
    const body = (await (await get("/?from=2026-07-01&to=2026-07-01&groupBy=partner")).json()) as any;
    expect(body.totals.netSales).toBe(77);
    const correctionDay = (await (await get("/?from=2026-06-05&to=2026-06-05&groupBy=partner")).json()) as any;
    expect(correctionDay.totals.netSales).toBe(-30);
    const otherDay = (await (await get("/?from=2026-06-30&to=2026-06-30&groupBy=partner")).json()) as any;
    expect(otherDay.totals.netSales).toBe(0);
  });
});

describe("GET /api/analytics/sales: 前年との比較", () => {
  it("compare=true では前年の同じ期間の純売上と増減率を付ける(取引先別)", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=partner&compare=true`)).json()) as any;
    expect(body.compare).toBe(true);
    expect(body.previousFrom).toBe("2025-04-01");
    expect(body.previousTo).toBe("2025-06-30");
    const p1 = body.rows.find((r: any) => r.key === "P-1");
    expect(p1.previousNetSales).toBe(500);
    expect(p1.changeRate).toBeCloseTo((570 - 500) / 500, 6);
    const p2 = body.rows.find((r: any) => r.key === "P-2");
    expect(p2.previousNetSales).toBe(0);
    expect(p2.changeRate).toBeNull();
    expect(body.totals.previousNetSales).toBe(500);
  });

  it("月別の比較では、前年の同じ月を今年の行に付ける", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=month&compare=true`)).json()) as any;
    const may = body.rows.find((r: any) => r.key === "2026-05");
    expect(may.previousNetSales).toBe(500);
    expect(may.changeRate).toBeCloseTo((1250 - 500) / 500, 6);
  });

  it("前年だけに売上がある取引先も、今年の 0 の行として出す", async () => {
    const now = new Date("2026-12-01T00:00:00Z");
    await db.insert(schema.partners).values({ id: "P-OLD", name: "前年だけの得意先", type: "CUSTOMER", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.salesInvoices).values({
      id: "SI-OLD",
      partnerId: "P-OLD",
      invoiceDate: new Date("2025-04-10T00:00:00+09:00"),
      status: "APPROVED",
      documentType: "SALE",
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    await db.insert(schema.salesInvoiceItems).values({ id: "SII-OLD", salesInvoiceId: "SI-OLD", itemName: "旧品", quantity: 1, unitPrice: 800, amount: 800 });

    const body = (await (await get(`/?${PERIOD}&groupBy=partner&compare=true`)).json()) as any;
    const old = body.rows.find((r: any) => r.key === "P-OLD");
    expect(old.netSales).toBe(0);
    expect(old.count).toBe(0);
    expect(old.previousNetSales).toBe(800);
    expect(old.changeRate).toBe(-1);
  });
});

// 伝票の符号の決め方(売上・粗利)。各伝票を別の月に置き、月別で1行ずつ確かめる。原価の単価は期間の仕入の平均(下の仕入は単価 90)
describe("GET /api/analytics/sales: 伝票の符号(通常・負の金額の値引行・返品・値引・訂正)", () => {
  async function seedSignCases() {
    // 仕入(8月): 品目A 10個・1,000円 と、通常の仕入の中の値引の行(金額 −100・数量 1 → 数量は 0)。平均単価 = 900 ÷ 10 = 90
    await insertEach(db, schema.purchaseRecognitions, [
      { id: "PR-SIGN-1", partnerId: "P-1", recognitionDate: jst("2026-08-01T00:00:00"), status: "APPROVED", documentType: "PURCHASE", ...auditColumns },
    ]);
    await insertEach(db, schema.purchaseRecognitionItems, [
      { id: "PRI-SIGN-1", purchaseRecognitionId: "PR-SIGN-1", itemId: "ITEM-A", itemName: "品目A", quantity: 10, unitPrice: 100, amount: 1000 },
      { id: "PRI-SIGN-2", purchaseRecognitionId: "PR-SIGN-1", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 100, amount: -100 },
    ]);
    // 売上: 月ごとに1伝票(P-2・品目A)
    const sales = [
      // 8月: 通常の売上(保存値の +)。売上 800・数量 4・原価 360
      { id: "SI-SIGN-1", month: "2026-08-10", type: "SALE", lines: [{ qty: 4, amount: 800 }] },
      // 9月: 通常の売上の中の値引の行(金額 −100)。売上は 200 − 100 = 100、数量は 2(値引の行は 0)・原価 180
      { id: "SI-SIGN-2", month: "2026-09-10", type: "SALE", lines: [{ qty: 2, amount: 200 }, { qty: 1, amount: -100 }] },
      // 10月: 値引(保存値は +50)。純売上 −50・数量 0・原価 0
      { id: "SI-SIGN-3", month: "2026-10-10", type: "DISCOUNT", lines: [{ qty: 2, amount: 50 }] },
      // 11月: 値引(保存値は −30)。純売上 −30(−ABS)・数量 0・原価 0
      { id: "SI-SIGN-4", month: "2026-11-10", type: "DISCOUNT", lines: [{ qty: 2, amount: -30 }] },
      // 12月: 返品(保存値は +100・数量 1)。純売上 −100・数量 −1・原価 −90
      { id: "SI-SIGN-5", month: "2026-12-10", type: "RETURN", lines: [{ qty: 1, amount: 100 }] },
      // 1月: 返品(保存値は −300・数量 −2)。純売上 −300・数量 −2・原価 −180
      { id: "SI-SIGN-6", month: "2027-01-10", type: "RETURN", lines: [{ qty: -2, amount: -300 }] },
      // 2月: 訂正(保存値は +40・数量 1)。純売上 −40・数量 −1・原価 −90
      { id: "SI-SIGN-7", month: "2027-02-10", type: "CORRECTION", lines: [{ qty: 1, amount: 40 }] },
      // 3月: 訂正(保存値は −60・数量 −1)。純売上 −60・数量 −1・原価 −90
      { id: "SI-SIGN-8", month: "2027-03-10", type: "CORRECTION", lines: [{ qty: -1, amount: -60 }] },
    ];
    await insertEach(
      db,
      schema.salesInvoices,
      sales.map((s) => ({
        id: s.id,
        partnerId: "P-2",
        invoiceDate: jst(`${s.month}T00:00:00`),
        status: "APPROVED",
        documentType: s.type,
        ...auditColumns,
      })),
    );
    const items = sales.flatMap((s) =>
      s.lines.map((l, i) => ({
        id: `${s.id}-L${i + 1}`,
        salesInvoiceId: s.id,
        itemId: "ITEM-A",
        itemName: "品目A",
        quantity: l.qty,
        unitPrice: 100,
        amount: l.amount,
      })),
    );
    await insertEach(db, schema.salesInvoiceItems, items);
  }

  // 月ごとの期待値(sales・returns・discounts・corrections・netSales・cost・grossProfit)
  const expected: Record<string, Record<string, number>> = {
    "2026-08": { sales: 800, returns: 0, discounts: 0, corrections: 0, netSales: 800, cost: 360, grossProfit: 440 },
    "2026-09": { sales: 100, returns: 0, discounts: 0, corrections: 0, netSales: 100, cost: 180, grossProfit: -80 },
    "2026-10": { sales: 0, returns: 0, discounts: -50, corrections: 0, netSales: -50, cost: 0, grossProfit: -50 },
    "2026-11": { sales: 0, returns: 0, discounts: -30, corrections: 0, netSales: -30, cost: 0, grossProfit: -30 },
    "2026-12": { sales: 0, returns: -100, discounts: 0, corrections: 0, netSales: -100, cost: -90, grossProfit: -10 },
    "2027-01": { sales: 0, returns: -300, discounts: 0, corrections: 0, netSales: -300, cost: -180, grossProfit: -120 },
    "2027-02": { sales: 0, returns: 0, discounts: 0, corrections: -40, netSales: -40, cost: -90, grossProfit: 50 },
    "2027-03": { sales: 0, returns: 0, discounts: 0, corrections: -60, netSales: -60, cost: -90, grossProfit: 30 },
  };

  it("通常・負の金額の値引行・値引・返品・訂正の行ごとに、純売上・原価(数量)・粗利が決まった値になる", async () => {
    await seedSignCases();
    const body = (await (await get("/?from=2026-08-01&to=2027-03-31&groupBy=month")).json()) as any;
    for (const [month, want] of Object.entries(expected)) {
      const row = body.rows.find((r: any) => r.key === month);
      expect(row, month).toBeDefined();
      for (const [field, value] of Object.entries(want)) {
        expect(row[field], `${month} ${field}`).toBe(value);
      }
    }
  });
});

describe("GET /api/analytics/sales: 件数(伝票の数)", () => {
  // 期間(2026-04-01〜06-30)の承認済みの伝票は 6 件(SI-1 売上・SI-2 返品・SI-3 値引・SI-4・SI-5 売上・SI-7 訂正)。下書き(SI-6)・期間外(SI-8・SI-9)は数えない
  it("承認済みの伝票を、売上・返品・値引・訂正のすべてで数える(下書き・期間外は数えない)", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=partner`)).json()) as any;
    expect(body.totals.count).toBe(6);
    expect(body.rows.find((r: any) => r.key === "P-1").count).toBe(3);
    expect(body.rows.find((r: any) => r.key === "P-2").count).toBe(3);
  });

  it("同じ伝票の複数の明細は1件に数える。合計は伝票の全体の数で、行の件数の和にはならない", async () => {
    // 2026-05-30 の売上(P-1)。品目A の明細が2行、品目B の明細が1行
    await insertEach(db, schema.salesInvoices, [
      { id: "SI-MULTI", partnerId: "P-1", invoiceDate: jst("2026-05-30T00:00:00"), status: "APPROVED", documentType: "SALE", ...auditColumns },
    ]);
    await insertEach(db, schema.salesInvoiceItems, [
      { id: "SII-M1", salesInvoiceId: "SI-MULTI", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 100, amount: 100 },
      { id: "SII-M2", salesInvoiceId: "SI-MULTI", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 200, amount: 200 },
      { id: "SII-M3", salesInvoiceId: "SI-MULTI", itemId: "ITEM-B", itemName: "品目B", quantity: 1, unitPrice: 300, amount: 300 },
    ]);

    const byPartner = (await (await get(`/?${PERIOD}&groupBy=partner`)).json()) as any;
    expect(byPartner.rows.find((r: any) => r.key === "P-1").count).toBe(4);
    expect(byPartner.totals.count).toBe(7);

    const byItem = (await (await get(`/?${PERIOD}&groupBy=item`)).json()) as any;
    // 品目A: SI-1・SI-2・SI-7 と SI-MULTI(2行でも1件)。品目B: SI-4 と SI-MULTI
    expect(byItem.rows.find((r: any) => r.key === "ITEM-A").count).toBe(4);
    expect(byItem.rows.find((r: any) => r.key === "ITEM-B").count).toBe(2);
    expect(byItem.totals.count).toBe(7);
    const rowSum = byItem.rows.reduce((sum: number, r: any) => sum + r.count, 0);
    expect(rowSum).toBe(8);

    const byMonth = (await (await get(`/?${PERIOD}&groupBy=month`)).json()) as any;
    expect(byMonth.totals.count).toBe(7);
  });

  it("取引先と品目で絞ると、件数も絞られる", async () => {
    const byPartner = (await (await get(`/?${PERIOD}&groupBy=month&partnerId=P-2`)).json()) as any;
    expect(byPartner.totals.count).toBe(3);
    const byItemA = (await (await get(`/?${PERIOD}&groupBy=month&itemId=ITEM-A`)).json()) as any;
    expect(byItemA.totals.count).toBe(3);
    const byItemB = (await (await get(`/?${PERIOD}&groupBy=partner&itemId=ITEM-B`)).json()) as any;
    expect(byItemB.totals.count).toBe(1);
    expect(byItemB.rows.find((r: any) => r.key === "P-2").count).toBe(1);
  });
});
