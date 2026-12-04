import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { analyticsPurchasesRouter as analyticsPurchasesRouterBase } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { seedPurchasesFixtures } from "./purchases.test-fixtures";
import { createDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";
import { auditColumns, insertEach, jst } from "../common/analytics-test-fixtures";

const router = asUserWithScreenPermissions(analyticsPurchasesRouterBase, ["analytics_purchases"]);
const noPermissionRouter = asUserWithScreenPermissions(analyticsPurchasesRouterBase, []);
const db = createDb(env.DB);

beforeEach(async () => {
  await seedPurchasesFixtures(db);
});

async function get(path: string, target = router) {
  const ctx = createExecutionContext();
  const res = await target.request(path, { method: "GET" }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const PERIOD = "from=2026-04-01&to=2026-06-30";

describe("GET /api/analytics/purchases: 権限と条件の検査", () => {
  it("analytics_purchases の read が無いユーザーは 403", async () => {
    const res = await get(`/?${PERIOD}`, noPermissionRouter);
    expect(res.status).toBe(403);
  });

  it("from・to が無い・日付の形式が不正・実在しない日付は 400", async () => {
    expect((await get("/")).status).toBe(400);
    expect((await get("/?from=2026/04/01&to=2026-06-30")).status).toBe(400);
    expect((await get("/?from=2026-02-30&to=2026-06-30")).status).toBe(400);
  });

  it("開始日が終了日より後、groupBy・compare が不正なら 400。原価・粗利の列の単位(salesPerson)も使えない", async () => {
    expect((await get("/?from=2026-07-01&to=2026-06-30")).status).toBe(400);
    expect((await get(`/?${PERIOD}&groupBy=city`)).status).toBe(400);
    expect((await get(`/?${PERIOD}&groupBy=salesPerson`)).status).toBe(400);
    expect((await get(`/?${PERIOD}&compare=yes`)).status).toBe(400);
  });
});

describe("GET /api/analytics/purchases: 状態・期間・符号(返品・値引・訂正)", () => {
  it("承認済みの仕入だけを数え、返品・値引・訂正は純額に負の値で入れる", async () => {
    const body = (await (await get(`/?${PERIOD}`)).json()) as any;
    expect(body.groupBy).toBe("month");
    expect(body.compare).toBe(false);
    expect(body.previousFrom).toBeNull();
    // 仕入: PR-1 1,000 + PR-2 1,500 + PR-8 400 + PR-11 60 = 2,960
    expect(body.totals.purchase).toBe(2960);
    // 返品 PR-3 −250、値引 PR-6 −50、訂正 PR-7 −30。下書き(100)・承認待ち(9,999)・期間外は入らない
    expect(body.totals.returns).toBe(-250);
    expect(body.totals.discounts).toBe(-50);
    expect(body.totals.corrections).toBe(-30);
    expect(body.totals.netAmount).toBe(2630);
    // 数量: 仕入 10 + 10 + 1 + 1、返品 −2、値引 0(品物が動かない)、訂正 −1
    expect(body.totals.netQuantity).toBe(19);
    expect(body.totals.count).toBe(7);
    expect(body.totals.previousNetAmount).toBeNull();
    expect(body.totals.changeRate).toBeNull();
  });

  it("期間は日本時間の仕入日で判定する(開始日の 0 時は含み、前日の 23 時台は含まない)", async () => {
    const day = (await (await get("/?from=2026-04-01&to=2026-04-01")).json()) as any;
    // PR-11(4/1 0時)だけ。PR-10(3/31 23:59:59 日本時間)は入らない
    expect(day.totals.netAmount).toBe(60);
    expect(day.totals.count).toBe(1);
    const before = (await (await get("/?from=2026-03-31&to=2026-03-31")).json()) as any;
    expect(before.totals.netAmount).toBe(4321);
  });

  it("終了日の 0 時の仕入は含み、翌日(7/1)の仕入は含まない", async () => {
    const lastDay = (await (await get("/?from=2026-06-30&to=2026-06-30")).json()) as any;
    expect(lastDay.totals.netAmount).toBe(0);
    const june = (await (await get("/?from=2026-06-01&to=2026-06-30")).json()) as any;
    expect(june.totals.netAmount).toBe(1250);
    const nextDay = (await (await get("/?from=2026-07-01&to=2026-07-01")).json()) as any;
    expect(nextDay.totals.netAmount).toBe(77);
  });
});

describe("GET /api/analytics/purchases: 集計の単位", () => {
  it("取引先別: 仕入・返品・値引・訂正・純額・純数量・伝票の数を取引先ごとに出す", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=partner`)).json()) as any;
    expect(body.groupBy).toBe("partner");
    const p1 = body.rows.find((r: any) => r.key === "P-1");
    expect(p1.name).toBe("得意先A");
    expect(p1.purchase).toBe(2560);
    expect(p1.returns).toBe(-250);
    expect(p1.discounts).toBe(0);
    expect(p1.corrections).toBe(0);
    expect(p1.netAmount).toBe(2310);
    expect(p1.netQuantity).toBe(19);
    expect(p1.count).toBe(4);
    const p2 = body.rows.find((r: any) => r.key === "P-2");
    expect(p2.name).toBe("得意先B");
    expect(p2.purchase).toBe(400);
    expect(p2.discounts).toBe(-50);
    expect(p2.corrections).toBe(-30);
    expect(p2.netAmount).toBe(320);
    // P-2 の数量: 値引 0、訂正 −1、仕入 +1
    expect(p2.netQuantity).toBe(0);
    expect(p2.count).toBe(3);
  });

  it("品目別: 品目が無い明細(値引)は品目名で分ける。訂正・値引の品目は純額に負の値で入る", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=item`)).json()) as any;
    const itemA = body.rows.find((r: any) => r.key === "ITEM-A");
    expect(itemA.name).toBe("品目A");
    expect(itemA.netAmount).toBe(2310);
    expect(itemA.count).toBe(4);
    const itemB = body.rows.find((r: any) => r.key === "ITEM-B");
    expect(itemB.corrections).toBe(-30);
    expect(itemB.netAmount).toBe(370);
    expect(itemB.netQuantity).toBe(0);
    expect(itemB.count).toBe(2);
    const discountLine = body.rows.find((r: any) => r.key === null);
    expect(discountLine.name).toBe("値引");
    expect(discountLine.discounts).toBe(-50);
    expect(discountLine.netAmount).toBe(-50);
    // 値引は数量を動かさない(0)
    expect(discountLine.netQuantity).toBe(0);
  });

  it("月別: 仕入日(日本時間)の年月でまとめ、時系列に並べる", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=month`)).json()) as any;
    expect(body.rows.map((r: any) => r.key)).toEqual(["2026-04", "2026-05", "2026-06"]);
    expect(body.rows.map((r: any) => r.netAmount)).toEqual([60, 1320, 1250]);
    expect(body.rows.map((r: any) => r.count)).toEqual([1, 4, 2]);
  });

  it("担当者別: 仕入の購買担当者の社員番号ごとに名前を付ける。担当者が無い仕入は(未設定)", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=person`)).json()) as any;
    const emp1 = body.rows.find((r: any) => r.key === "EMP001");
    expect(emp1.name).toBe("田中");
    expect(emp1.netAmount).toBe(2250);
    expect(emp1.count).toBe(3);
    expect(body.rows.find((r: any) => r.key === "EMP002").netAmount).toBe(60);
    const none = body.rows.find((r: any) => r.key === null);
    expect(none.name).toBe("(未設定)");
    expect(none.netAmount).toBe(320);
    expect(none.count).toBe(3);
  });

  it("部門別: 担当者の所属部門で集計し、部門の無い担当者・担当者なしは(未設定)", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=department`)).json()) as any;
    const dep = body.rows.find((r: any) => r.key === "DEP1");
    expect(dep.name).toBe("営業1部");
    expect(dep.netAmount).toBe(2250);
    expect(dep.count).toBe(3);
    const none = body.rows.find((r: any) => r.key === null);
    expect(none.name).toBe("(未設定)");
    expect(none.netAmount).toBe(380);
    expect(none.count).toBe(4);
  });
});

describe("GET /api/analytics/purchases: 条件(取引先・品目)と前年との比較", () => {
  it("partnerId と itemId で絞り込める", async () => {
    const byPartner = (await (await get(`/?${PERIOD}&groupBy=month&partnerId=P-2`)).json()) as any;
    expect(byPartner.totals.netAmount).toBe(320);
    expect(byPartner.totals.count).toBe(3);
    const byItem = (await (await get(`/?${PERIOD}&groupBy=partner&itemId=ITEM-B`)).json()) as any;
    expect(byItem.totals.netAmount).toBe(370);
    expect(byItem.totals.count).toBe(2);
  });

  it("compare=true では前年の同じ期間の純仕入と増減率を付ける(取引先別)", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=partner&compare=true`)).json()) as any;
    expect(body.compare).toBe(true);
    expect(body.previousFrom).toBe("2025-04-01");
    expect(body.previousTo).toBe("2025-06-30");
    const p1 = body.rows.find((r: any) => r.key === "P-1");
    expect(p1.previousNetAmount).toBe(1000);
    expect(p1.changeRate).toBeCloseTo((2310 - 1000) / 1000, 6);
    const p2 = body.rows.find((r: any) => r.key === "P-2");
    expect(p2.previousNetAmount).toBe(0);
    expect(p2.changeRate).toBeNull();
    expect(body.totals.previousNetAmount).toBe(1000);
    expect(body.totals.changeRate).toBeCloseTo((2630 - 1000) / 1000, 6);
  });

  it("月別の比較では、前年の同じ月を今年の行に付ける", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=month&compare=true`)).json()) as any;
    const may = body.rows.find((r: any) => r.key === "2026-05");
    expect(may.previousNetAmount).toBe(1000);
    expect(may.changeRate).toBeCloseTo((1320 - 1000) / 1000, 6);
  });

  it("前年だけに仕入がある取引先も、今年の 0 の行として出す", async () => {
    const now = new Date("2026-12-01T00:00:00Z");
    await db.insert(schema.partners).values({ id: "P-OLD", name: "前年だけの仕入先", type: "SUPPLIER", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.purchaseRecognitions).values({
      id: "PR-OLD",
      partnerId: "P-OLD",
      recognitionDate: new Date("2025-04-10T00:00:00+09:00"),
      status: "APPROVED",
      documentType: "PURCHASE",
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    await db.insert(schema.purchaseRecognitionItems).values({ id: "PRI-OLD", purchaseRecognitionId: "PR-OLD", itemName: "旧品", quantity: 1, unitPrice: 800, amount: 800 });

    const body = (await (await get(`/?${PERIOD}&groupBy=partner&compare=true`)).json()) as any;
    const old = body.rows.find((r: any) => r.key === "P-OLD");
    expect(old.netAmount).toBe(0);
    expect(old.count).toBe(0);
    expect(old.previousNetAmount).toBe(800);
    expect(old.changeRate).toBe(-1);
  });
});

// 伝票の符号の決め方(仕入)。各伝票を別の月に置き、月別で1行ずつ確かめる(品目A・取引先 P-1)
describe("GET /api/analytics/purchases: 伝票の符号(通常・負の金額の値引行・返品・値引・訂正)", () => {
  async function seedSignCases() {
    const cases = [
      // 8月: 通常の仕入(保存値 +400・数量 4)→ 仕入 400・純数量 4
      { id: "PR-SIGN-1", month: "2026-08-10", type: "PURCHASE", lines: [{ qty: 4, amount: 400 }] },
      // 9月: 通常の仕入の中の値引の行(金額 −100・数量 1)→ 仕入は 200 − 100 = 100・純数量 2(値引の行は 0)
      { id: "PR-SIGN-2", month: "2026-09-10", type: "PURCHASE", lines: [{ qty: 2, amount: 200 }, { qty: 1, amount: -100 }] },
      // 10月: 値引(保存値 +50・数量 2)→ 値引 −50・純数量 0
      { id: "PR-SIGN-3", month: "2026-10-10", type: "DISCOUNT", lines: [{ qty: 2, amount: 50 }] },
      // 11月: 値引(保存値 −30・数量 2)→ 値引 −30・純数量 0
      { id: "PR-SIGN-4", month: "2026-11-10", type: "DISCOUNT", lines: [{ qty: 2, amount: -30 }] },
      // 12月: 返品(保存値 +100・数量 1)→ 返品 −100・純数量 −1
      { id: "PR-SIGN-5", month: "2026-12-10", type: "RETURN", lines: [{ qty: 1, amount: 100 }] },
      // 1月: 返品(保存値 −300・数量 −2)→ 返品 −300・純数量 −2
      { id: "PR-SIGN-6", month: "2027-01-10", type: "RETURN", lines: [{ qty: -2, amount: -300 }] },
      // 2月: 訂正(保存値 +40・数量 1)→ 訂正 −40・純数量 −1
      { id: "PR-SIGN-7", month: "2027-02-10", type: "CORRECTION", lines: [{ qty: 1, amount: 40 }] },
      // 3月: 訂正(保存値 −60・数量 −1)→ 訂正 −60・純数量 −1
      { id: "PR-SIGN-8", month: "2027-03-10", type: "CORRECTION", lines: [{ qty: -1, amount: -60 }] },
    ];
    await insertEach(
      db,
      schema.purchaseRecognitions,
      cases.map((c) => ({
        id: c.id,
        partnerId: "P-1",
        recognitionDate: jst(`${c.month}T00:00:00`),
        status: "APPROVED",
        documentType: c.type,
        purchasePersonEmployeeNumber: "EMP001",
        ...auditColumns,
      })),
    );
    await insertEach(
      db,
      schema.purchaseRecognitionItems,
      cases.flatMap((c) =>
        c.lines.map((l, i) => ({
          id: `${c.id}-L${i + 1}`,
          purchaseRecognitionId: c.id,
          itemId: "ITEM-A",
          itemName: "品目A",
          quantity: l.qty,
          unitPrice: 100,
          amount: l.amount,
        })),
      ),
    );
  }

  // 月ごとの期待値(purchase・returns・discounts・corrections・netAmount・netQuantity)
  const expected: Record<string, Record<string, number>> = {
    "2026-08": { purchase: 400, returns: 0, discounts: 0, corrections: 0, netAmount: 400, netQuantity: 4 },
    "2026-09": { purchase: 100, returns: 0, discounts: 0, corrections: 0, netAmount: 100, netQuantity: 2 },
    "2026-10": { purchase: 0, returns: 0, discounts: -50, corrections: 0, netAmount: -50, netQuantity: 0 },
    "2026-11": { purchase: 0, returns: 0, discounts: -30, corrections: 0, netAmount: -30, netQuantity: 0 },
    "2026-12": { purchase: 0, returns: -100, discounts: 0, corrections: 0, netAmount: -100, netQuantity: -1 },
    "2027-01": { purchase: 0, returns: -300, discounts: 0, corrections: 0, netAmount: -300, netQuantity: -2 },
    "2027-02": { purchase: 0, returns: 0, discounts: 0, corrections: -40, netAmount: -40, netQuantity: -1 },
    "2027-03": { purchase: 0, returns: 0, discounts: 0, corrections: -60, netAmount: -60, netQuantity: -1 },
  };

  it("通常・負の金額の値引行・値引・返品・訂正の行ごとに、金額と純数量が決まった値になる", async () => {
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
