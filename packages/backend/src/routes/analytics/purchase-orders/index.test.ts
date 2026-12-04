import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { analyticsPurchaseOrdersRouter as analyticsPurchaseOrdersRouterBase } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { seedPurchaseOrdersFixtures } from "./purchase-orders.test-fixtures";
import { createDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";

const router = asUserWithScreenPermissions(analyticsPurchaseOrdersRouterBase, ["analytics_purchase_orders"]);
const noPermissionRouter = asUserWithScreenPermissions(analyticsPurchaseOrdersRouterBase, []);
const db = createDb(env.DB);

beforeEach(async () => {
  await seedPurchaseOrdersFixtures(db);
});

async function get(path: string, target = router) {
  const ctx = createExecutionContext();
  const res = await target.request(path, { method: "GET" }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const PERIOD = "from=2026-04-01&to=2026-06-30";

describe("GET /api/analytics/purchase-orders: 権限と条件の検査", () => {
  it("analytics_purchase_orders の read が無いユーザーは 403", async () => {
    const res = await get(`/?${PERIOD}`, noPermissionRouter);
    expect(res.status).toBe(403);
  });

  it("from・to が無い・日付の形式が不正・実在しない日付は 400", async () => {
    expect((await get("/")).status).toBe(400);
    expect((await get("/?from=2026/04/01&to=2026-06-30")).status).toBe(400);
    expect((await get("/?from=2026-02-30&to=2026-06-30")).status).toBe(400);
  });

  it("開始日が終了日より後、groupBy・compare が不正なら 400", async () => {
    expect((await get("/?from=2026-07-01&to=2026-06-30")).status).toBe(400);
    expect((await get(`/?${PERIOD}&groupBy=city`)).status).toBe(400);
    expect((await get(`/?${PERIOD}&compare=yes`)).status).toBe(400);
  });
});

describe("GET /api/analytics/purchase-orders: 状態の絞り込み・期間", () => {
  it("承認済みの発注だけを数える(下書き・承認待ち・削除承認待ちは入らない)", async () => {
    const body = (await (await get(`/?${PERIOD}`)).json()) as any;
    expect(body.groupBy).toBe("month");
    expect(body.compare).toBe(false);
    // PO-1 1,600 + PO-2 600 + PO-3 500 + PO-7 200 + PO-9 100。下書き(99 × 1)・承認待ち(9,999)・削除承認待ち(8,888)は入らない
    expect(body.totals.amount).toBe(3000);
    expect(body.totals.quantity).toBe(21);
    expect(body.totals.count).toBe(5);
    expect(body.totals.previousAmount).toBeNull();
    expect(body.totals.changeRate).toBeNull();
  });

  it("期間は日本時間の発注日で判定する(開始日の 0 時は含み、前日の 23 時台は含まない)", async () => {
    const day = (await (await get("/?from=2026-04-01&to=2026-04-01")).json()) as any;
    // PO-9(4/1 0時)だけ。PO-8(3/31 23:59:59 日本時間)は入らない
    expect(day.totals.amount).toBe(100);
    expect(day.totals.count).toBe(1);
    const before = (await (await get("/?from=2026-03-31&to=2026-03-31")).json()) as any;
    expect(before.totals.amount).toBe(777);
  });

  it("終了日の 0 時の発注は含み、翌日(7/1)の発注は含まない", async () => {
    const lastDay = (await (await get("/?from=2026-06-30&to=2026-06-30")).json()) as any;
    expect(lastDay.totals.amount).toBe(200);
    const nextDay = (await (await get("/?from=2026-07-01&to=2026-07-01")).json()) as any;
    expect(nextDay.totals.amount).toBe(0);
  });
});

describe("GET /api/analytics/purchase-orders: 集計の単位", () => {
  it("取引先別: 金額(数量 × 単価)・数量・件数を取引先ごとに出す", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=partner`)).json()) as any;
    expect(body.groupBy).toBe("partner");
    const p1 = body.rows.find((r: any) => r.key === "P-1");
    expect(p1.name).toBe("得意先A");
    expect(p1.amount).toBe(2400);
    expect(p1.quantity).toBe(18);
    expect(p1.count).toBe(3);
    const p2 = body.rows.find((r: any) => r.key === "P-2");
    expect(p2.name).toBe("得意先B");
    expect(p2.amount).toBe(600);
    expect(p2.quantity).toBe(3);
    expect(p2.count).toBe(2);
  });

  it("品目別: 品目ごとに金額を出す。同じ発注の複数の明細は、品目ごとの件数に別々に数える", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=item`)).json()) as any;
    const itemA = body.rows.find((r: any) => r.key === "ITEM-A");
    expect(itemA.name).toBe("品目A");
    expect(itemA.amount).toBe(1900);
    expect(itemA.quantity).toBe(18);
    expect(itemA.count).toBe(4);
    const itemB = body.rows.find((r: any) => r.key === "ITEM-B");
    expect(itemB.amount).toBe(1100);
    expect(itemB.count).toBe(2);
  });

  it("月別: 発注日(日本時間)の年月でまとめ、時系列に並べる", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=month`)).json()) as any;
    expect(body.rows.map((r: any) => r.key)).toEqual(["2026-04", "2026-05", "2026-06"]);
    expect(body.rows.map((r: any) => r.amount)).toEqual([100, 2200, 700]);
    expect(body.rows.map((r: any) => r.count)).toEqual([1, 2, 2]);
  });

  it("担当者別: 発注の購買担当者の社員番号ごとに名前を付ける。担当者が無い発注は(未設定)", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=person`)).json()) as any;
    expect(body.rows.find((r: any) => r.key === "EMP001").name).toBe("田中");
    expect(body.rows.find((r: any) => r.key === "EMP001").amount).toBe(2400);
    expect(body.rows.find((r: any) => r.key === "EMP002").amount).toBe(100);
    expect(body.rows.find((r: any) => r.key === null).name).toBe("(未設定)");
    expect(body.rows.find((r: any) => r.key === null).amount).toBe(500);
  });

  it("部門別: 担当者の所属部門で集計し、部門の無い担当者・担当者なしは(未設定)", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=department`)).json()) as any;
    const dep = body.rows.find((r: any) => r.key === "DEP1");
    expect(dep.name).toBe("営業1部");
    expect(dep.amount).toBe(2400);
    expect(dep.count).toBe(3);
    const none = body.rows.find((r: any) => r.key === null);
    expect(none.name).toBe("(未設定)");
    expect(none.amount).toBe(600);
    expect(none.count).toBe(2);
  });
});

describe("GET /api/analytics/purchase-orders: 条件(取引先・品目)と前年との比較", () => {
  it("partnerId と itemId で絞り込める", async () => {
    const byPartner = (await (await get(`/?${PERIOD}&groupBy=month&partnerId=P-2`)).json()) as any;
    expect(byPartner.totals.amount).toBe(600);
    expect(byPartner.totals.count).toBe(2);
    const byItem = (await (await get(`/?${PERIOD}&groupBy=partner&itemId=ITEM-B`)).json()) as any;
    expect(byItem.totals.amount).toBe(1100);
    expect(byItem.totals.count).toBe(2);
  });

  it("compare=true では前年の同じ期間の金額と増減率を付ける(取引先別)", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=partner&compare=true`)).json()) as any;
    expect(body.compare).toBe(true);
    expect(body.previousFrom).toBe("2025-04-01");
    expect(body.previousTo).toBe("2025-06-30");
    const p1 = body.rows.find((r: any) => r.key === "P-1");
    expect(p1.previousAmount).toBe(400);
    expect(p1.changeRate).toBeCloseTo((2400 - 400) / 400, 6);
    const p2 = body.rows.find((r: any) => r.key === "P-2");
    expect(p2.previousAmount).toBe(0);
    expect(p2.changeRate).toBeNull();
    expect(body.totals.previousAmount).toBe(400);
  });

  it("月別の比較では、前年の同じ月を今年の行に付ける", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=month&compare=true`)).json()) as any;
    const may = body.rows.find((r: any) => r.key === "2026-05");
    expect(may.previousAmount).toBe(400);
    expect(may.changeRate).toBeCloseTo((2200 - 400) / 400, 6);
  });

  it("前年だけに発注がある取引先も、今年の 0 の行として出す", async () => {
    const now = new Date("2026-12-01T00:00:00Z");
    await db.insert(schema.partners).values({ id: "P-OLD", name: "前年だけの仕入先", type: "SUPPLIER", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.orders).values({
      id: "PO-OLD",
      partnerId: "P-OLD",
      orderDate: new Date("2025-04-10T00:00:00+09:00"),
      status: "APPROVED",
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    await db.insert(schema.orderItems).values({ id: "POI-OLD", orderId: "PO-OLD", itemName: "旧品", quantity: 1, unitPrice: 800 });

    const body = (await (await get(`/?${PERIOD}&groupBy=partner&compare=true`)).json()) as any;
    const old = body.rows.find((r: any) => r.key === "P-OLD");
    expect(old.amount).toBe(0);
    expect(old.count).toBe(0);
    expect(old.previousAmount).toBe(800);
    expect(old.changeRate).toBe(-1);
  });
});
