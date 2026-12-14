import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { analyticsPurchaseRequestsRouter as analyticsPurchaseRequestsRouterBase } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { seedPurchaseRequestsFixtures } from "./purchase-requests.test-fixtures";
import { createDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";
import { auditColumns, insertEach, jst } from "../common/analytics-test-fixtures";

const router = asUserWithScreenPermissions(analyticsPurchaseRequestsRouterBase, ["analytics_purchase_requests"]);
const noPermissionRouter = asUserWithScreenPermissions(analyticsPurchaseRequestsRouterBase, []);
const db = createDb(env.DB);

beforeEach(async () => {
  await seedPurchaseRequestsFixtures(db);
});

async function get(path: string, target = router) {
  const ctx = createExecutionContext();
  const res = await target.request(path, { method: "GET" }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const PERIOD = "from=2026-04-01&to=2026-06-30";

describe("GET /api/analytics/purchase-requests: 権限と条件の検査", () => {
  it("analytics_purchase_requests の read が無いユーザーは 403", async () => {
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
    expect((await get(`/?${PERIOD}&groupBy=salesPerson`)).status).toBe(400);
    expect((await get(`/?${PERIOD}&compare=yes`)).status).toBe(400);
  });
});

describe("GET /api/analytics/purchase-requests: 状態の絞り込み・期間", () => {
  it("承認済みの購買申請だけを数える(下書き・承認待ち・削除承認待ちは入らない)", async () => {
    const body = (await (await get(`/?${PERIOD}`)).json()) as any;
    expect(body.groupBy).toBe("month");
    expect(body.compare).toBe(false);
    expect(body.previousFrom).toBeNull();
    // PR-1 1,100 + PR-2 200 + PR-3 700 + PR-7 500 + PR-10 10。下書き(99,999)・承認待ち(5,000)・削除承認待ち(9,999)は入らない
    expect(body.totals.amount).toBe(2510);
    expect(body.totals.quantity).toBe(12);
    expect(body.totals.count).toBe(5);
    expect(body.totals.previousAmount).toBeNull();
    expect(body.totals.changeRate).toBeNull();
  });

  it("期間は日本時間の申請日(登録日時)で判定する(開始日の 0 時は含み、前日の 23 時台は含まない)", async () => {
    const day = (await (await get("/?from=2026-04-01&to=2026-04-01")).json()) as any;
    // PR-10(4/1 0時)だけ。PR-9(3/31 23:59:59 日本時間)は入らない
    expect(day.totals.amount).toBe(10);
    expect(day.totals.count).toBe(1);
    const before = (await (await get("/?from=2026-03-31&to=2026-03-31")).json()) as any;
    expect(before.totals.amount).toBe(1234);
    expect(before.totals.count).toBe(1);
  });

  it("日本時間の日付の境界: UTC の 15:00(日本時間の翌日 0 時)は翌日の申請に数える", async () => {
    // 2026-06-30 15:00 UTC = 2026-07-01 0時(日本時間)。6月ではなく7月に入る
    await insertEach(db, schema.purchaseRequests, [
      { id: "PR-UTC", title: "境界", partnerId: "P-1", applicantId: "EMP001", departmentSurrogateId: "DEP1", status: "APPROVED", totalAmount: 5000, ...auditColumns, createdAt: new Date("2026-06-30T15:00:00Z") },
    ]);
    await insertEach(db, schema.purchaseRequestItems, [
      { id: "PRI-UTC", requestId: "PR-UTC", itemId: "ITEM-A", quantity: 1, estimatedUnitPrice: 5000 },
    ]);
    const june = (await (await get("/?from=2026-06-30&to=2026-06-30")).json()) as any;
    expect(june.totals.amount).toBe(500);
    const july = (await (await get("/?from=2026-07-01&to=2026-07-01")).json()) as any;
    expect(july.totals.amount).toBe(5077);
    expect(july.totals.count).toBe(2);
  });

  it("終了日の 0 時の申請は含み、翌日(7/1)の申請は含まない", async () => {
    const lastDay = (await (await get("/?from=2026-06-30&to=2026-06-30")).json()) as any;
    expect(lastDay.totals.amount).toBe(500);
    const nextDay = (await (await get("/?from=2026-07-01&to=2026-07-01")).json()) as any;
    expect(nextDay.totals.amount).toBe(77);
  });

  it("金額は数量 × 見積単価(税抜)。小数の数量は金額を四捨五入して返す", async () => {
    // 数量 1.5 × 見積単価 101 = 151.5 → 152(四捨五入)。数量は 1.5 のまま
    await insertEach(db, schema.purchaseRequests, [
      { id: "PR-FRAC", title: "小数", partnerId: "P-1", applicantId: "EMP001", departmentSurrogateId: "DEP1", status: "APPROVED", totalAmount: 152, ...auditColumns, createdAt: jst("2026-05-12T00:00:00") },
    ]);
    await insertEach(db, schema.purchaseRequestItems, [
      { id: "PRI-FRAC", requestId: "PR-FRAC", itemId: "ITEM-A", quantity: 1.5, estimatedUnitPrice: 101 },
    ]);
    const body = (await (await get("/?from=2026-05-12&to=2026-05-12")).json()) as any;
    expect(body.totals.amount).toBe(152);
    expect(body.totals.quantity).toBe(1.5);
    expect(body.totals.count).toBe(1);
  });
});

describe("GET /api/analytics/purchase-requests: 集計の単位", () => {
  it("取引先別: 金額・数量・件数(購買申請の数)を取引先ごとに出す。取引先の無い申請は(取引先なし)", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=partner`)).json()) as any;
    expect(body.groupBy).toBe("partner");
    const p1 = body.rows.find((r: any) => r.key === "P-1");
    expect(p1.name).toBe("得意先A");
    expect(p1.amount).toBe(1800);
    expect(p1.quantity).toBe(9);
    expect(p1.count).toBe(3);
    const p2 = body.rows.find((r: any) => r.key === "P-2");
    expect(p2.name).toBe("得意先B");
    expect(p2.amount).toBe(10);
    expect(p2.quantity).toBe(1);
    expect(p2.count).toBe(1);
    // 取引先の無い申請(PR-3)は取引先のキーが null の行として数える(除かない)
    const none = body.rows.find((r: any) => r.key === null);
    expect(none.name).toBe("(取引先なし)");
    expect(none.amount).toBe(700);
    expect(none.count).toBe(1);
    expect(body.totals.amount).toBe(2510);
  });

  it("品目別: 同じ申請の複数の明細は、品目ごとの件数に別々に数える。品目名が無い master の行は品目マスタの名前を使う", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=item`)).json()) as any;
    const itemA = body.rows.find((r: any) => r.key === "ITEM-A");
    expect(itemA.name).toBe("品目A");
    expect(itemA.amount).toBe(1510);
    expect(itemA.quantity).toBe(8);
    expect(itemA.count).toBe(4);
    const itemB = body.rows.find((r: any) => r.key === "ITEM-B");
    expect(itemB.name).toBe("品目B");
    expect(itemB.amount).toBe(600);
    expect(itemB.count).toBe(2);
    const nullItem = body.rows.find((r: any) => r.key === null);
    expect(nullItem.name).toBe("雑品");
    expect(nullItem.amount).toBe(400);
  });

  it("月別: 申請日(日本時間)の年月でまとめ、時系列に並べる", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=month`)).json()) as any;
    expect(body.rows.map((r: any) => r.key)).toEqual(["2026-04", "2026-05", "2026-06"]);
    expect(body.rows.map((r: any) => r.amount)).toEqual([10, 2000, 500]);
    expect(body.rows.map((r: any) => r.count)).toEqual([1, 3, 1]);
  });

  it("申請者別: 申請者の社員番号ごとに、申請者の名前を付ける", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=person`)).json()) as any;
    expect(body.rows.find((r: any) => r.key === "EMP001").name).toBe("田中");
    expect(body.rows.find((r: any) => r.key === "EMP001").amount).toBe(1800);
    expect(body.rows.find((r: any) => r.key === "EMP001").count).toBe(3);
    expect(body.rows.find((r: any) => r.key === "EMP002").name).toBe("佐藤");
    expect(body.rows.find((r: any) => r.key === "EMP002").amount).toBe(710);
    expect(body.rows.find((r: any) => r.key === "EMP002").count).toBe(2);
  });

  it("申請部署別: 申請の部署(申請部署)で集計する。申請者の所属部門では数えない", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=department`)).json()) as any;
    // PR-2 は申請者(田中・DEP1)の申請だが申請部署は DEP2 なので、購買部に数える
    const dep1 = body.rows.find((r: any) => r.key === "DEP1");
    expect(dep1.name).toBe("営業1部");
    expect(dep1.amount).toBe(1610);
    expect(dep1.count).toBe(3);
    const dep2 = body.rows.find((r: any) => r.key === "DEP2");
    expect(dep2.name).toBe("購買部");
    expect(dep2.amount).toBe(900);
    expect(dep2.count).toBe(2);
    expect(body.rows.find((r: any) => r.key === null)).toBeUndefined();
    expect(body.totals.amount).toBe(2510);
  });
});

describe("GET /api/analytics/purchase-requests: 条件(取引先・品目)と前年との比較", () => {
  it("partnerId と itemId で絞り込める", async () => {
    const byPartner = (await (await get(`/?${PERIOD}&groupBy=month&partnerId=P-2`)).json()) as any;
    expect(byPartner.totals.amount).toBe(10);
    expect(byPartner.totals.count).toBe(1);
    const byItem = (await (await get(`/?${PERIOD}&groupBy=partner&itemId=ITEM-B`)).json()) as any;
    expect(byItem.totals.amount).toBe(600);
    expect(byItem.totals.count).toBe(2);
    // 品目B の申請は PR-1(得意先A 300円)と PR-3(取引先なし 300円)
    // 同じ金額は名前順(「(取引先なし)」は「得意先A」より前)
    expect(byItem.rows.map((r: any) => [r.key, r.amount])).toEqual([
      [null, 300],
      ["P-1", 300],
    ]);
  });

  it("compare=true では前年の同じ期間の金額と増減率を付ける(取引先別)", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=partner&compare=true`)).json()) as any;
    expect(body.compare).toBe(true);
    expect(body.previousFrom).toBe("2025-04-01");
    expect(body.previousTo).toBe("2025-06-30");
    const p1 = body.rows.find((r: any) => r.key === "P-1");
    expect(p1.previousAmount).toBe(600);
    expect(p1.changeRate).toBeCloseTo((1800 - 600) / 600, 6);
    const p2 = body.rows.find((r: any) => r.key === "P-2");
    expect(p2.previousAmount).toBe(0);
    expect(p2.changeRate).toBeNull();
    expect(body.totals.previousAmount).toBe(600);
  });

  it("月別の比較では、前年の同じ月を今年の行に付ける", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=month&compare=true`)).json()) as any;
    const may = body.rows.find((r: any) => r.key === "2026-05");
    expect(may.previousAmount).toBe(600);
    expect(may.changeRate).toBeCloseTo((2000 - 600) / 600, 6);
  });

  it("前年だけに申請がある取引先も、今年の 0 の行として出す", async () => {
    const now = new Date("2026-12-01T00:00:00Z");
    await db.insert(schema.partners).values({ id: "P-OLD", name: "前年だけの得意先", type: "CUSTOMER", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.purchaseRequests).values({
      id: "PR-OLD",
      title: "前年だけ",
      partnerId: "P-OLD",
      applicantId: "EMP001",
      departmentSurrogateId: "DEP1",
      status: "APPROVED",
      totalAmount: 800,
      createdBy: "EMP001",
      createdAt: new Date("2025-04-10T00:00:00+09:00"),
      updatedBy: "EMP001",
      updatedAt: now,
    });
    await db.insert(schema.purchaseRequestItems).values({ id: "PRI-OLD", requestId: "PR-OLD", itemName: "旧品", quantity: 1, estimatedUnitPrice: 800 });

    const body = (await (await get(`/?${PERIOD}&groupBy=partner&compare=true`)).json()) as any;
    const old = body.rows.find((r: any) => r.key === "P-OLD");
    expect(old.amount).toBe(0);
    expect(old.count).toBe(0);
    expect(old.previousAmount).toBe(800);
    expect(old.changeRate).toBe(-1);
  });
});
