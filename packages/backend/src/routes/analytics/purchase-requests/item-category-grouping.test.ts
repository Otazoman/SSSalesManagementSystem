import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as schema from "../../../db/schema";
import { createDb } from "../../../platform/db/create-db";
import { analyticsPurchaseRequestsRouter as routerBase } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { seedPurchaseRequestsFixtures } from "./purchase-requests.test-fixtures";
import { auditColumns, insertEach } from "../common/analytics-test-fixtures";

// 購買申請の分析を「品目の分類」で集計する時の検査。1つの品目が複数の分類に入れば、それぞれの分類に数える。
// 分類の無い品目・品目の無い明細は「未分類」にまとめる。合計は分類の行の和ではなく全体から取る。
const router = asUserWithScreenPermissions(routerBase, ["analytics_purchase_requests"]);
const db = createDb(env.DB);
const PERIOD = "from=2026-04-01&to=2026-06-30";

async function get(path: string) {
  const ctx = createExecutionContext();
  const res = await router.request(path, { method: "GET" }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function resetCategories() {
  await db.delete(schema.analysisItemCategoryItems);
  await db.delete(schema.analysisItemCategories);
}

async function seedCategories(assignments: Record<string, string[]>) {
  const codes = Object.keys(assignments);
  await insertEach(db, schema.analysisItemCategories, codes.map((code, i) => ({
    code,
    name: `分類${code}`,
    sortOrder: i,
    isActive: true,
    ...auditColumns,
  })));
  const links = codes.flatMap((code) =>
    assignments[code].map((itemId) => ({ categoryCode: code, itemId, createdBy: "EMP001", createdAt: new Date() })),
  );
  await insertEach(db, schema.analysisItemCategoryItems, links);
}

beforeEach(async () => {
  await resetCategories();
  await seedPurchaseRequestsFixtures(db);
});

describe("購買申請の分析: 品目の分類で集計", () => {
  it("1つの品目が2つの分類に入る時、両方の分類に数える。分類の無い明細は未分類(合計は全体から)", async () => {
    // ITEM-A は CAT-X と CAT-Y、ITEM-B は CAT-X
    await seedCategories({ "CAT-X": ["ITEM-A", "ITEM-B"], "CAT-Y": ["ITEM-A"] });
    const body = (await (await get(`/?${PERIOD}&groupBy=itemCategory`)).json()) as any;

    expect(body.groupBy).toBe("itemCategory");
    const byKey = Object.fromEntries(body.rows.map((r: any) => [r.key ?? "null", r]));
    // CAT-X: ITEM-A の 1,510 + ITEM-B の 600。申請は PR-1・PR-2・PR-3・PR-7・PR-10 の5件
    expect(byKey["CAT-X"]).toMatchObject({ name: "分類CAT-X", amount: 2110, quantity: 11, count: 5 });
    // CAT-Y: ITEM-A の 1,510 だけ(ITEM-A は CAT-X にも入るので、二重に数える)。申請は4件
    expect(byKey["CAT-Y"]).toMatchObject({ name: "分類CAT-Y", amount: 1510, count: 4 });
    // 品目の無い明細(雑品 400 円・PR-3)は未分類
    expect(byKey["null"]).toMatchObject({ name: "未分類", amount: 400, quantity: 1, count: 1 });

    // 行の和(4,020)は全体(2,510)と一致しない。合計は全体の集計から取る
    const rowSum = body.rows.reduce((sum: number, r: any) => sum + r.amount, 0);
    expect(rowSum).toBe(4020);
    expect(body.totals).toMatchObject({ amount: 2510, quantity: 12, count: 5 });
  });

  it("分類が1つも無ければ、全部が未分類の1行になり、合計は全体と同じ", async () => {
    const body = (await (await get(`/?${PERIOD}&groupBy=itemCategory`)).json()) as any;
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]).toMatchObject({ key: null, name: "未分類", amount: 2510, quantity: 12, count: 5 });
    expect(body.totals).toMatchObject({ amount: 2510, quantity: 12, count: 5 });
  });

  it("前年の比較をつけると、分類ごとの前年の値と合計の前年の値も全体から取る", async () => {
    await seedCategories({ "CAT-X": ["ITEM-A", "ITEM-B"], "CAT-Y": ["ITEM-A"] });
    // 前年(2025-04-01〜2025-06-30)の申請は PR-old(ITEM-A 600 円)だけ
    const body = (await (await get(`/?${PERIOD}&groupBy=itemCategory&compare=true`)).json()) as any;
    const byKey = Object.fromEntries(body.rows.map((r: any) => [r.key ?? "null", r]));
    expect(byKey["CAT-X"].previousAmount).toBe(600);
    expect(byKey["CAT-Y"].previousAmount).toBe(600);
    expect(body.totals.previousAmount).toBe(600);
  });

  it("分類の無い期間(申請が無い)は空の行になり、合計は 0", async () => {
    await seedCategories({ "CAT-X": ["ITEM-A"] });
    const body = (await (await get("/?from=2030-01-01&to=2030-01-31&groupBy=itemCategory")).json()) as any;
    expect(body.rows).toEqual([]);
    expect(body.totals).toMatchObject({ amount: 0, quantity: 0, count: 0 });
  });

  it("既存の集計(品目別)は分類を使わず、今までどおり", async () => {
    await seedCategories({ "CAT-X": ["ITEM-A", "ITEM-B"], "CAT-Y": ["ITEM-A"] });
    const body = (await (await get(`/?${PERIOD}&groupBy=item`)).json()) as any;
    const byKey = Object.fromEntries(body.rows.map((r: any) => [r.key ?? "null", r]));
    expect(byKey["ITEM-A"].amount).toBe(1510);
    expect(byKey["ITEM-B"].amount).toBe(600);
    expect(body.totals.amount).toBe(2510);
  });

  it("無効(is_active = 0)の分類は数えない。無効の分類だけに入る品目は未分類に入る", async () => {
    await seedCategories({ "CAT-X": ["ITEM-A"] });
    const now = new Date();
    await insertEach(db, schema.analysisItemCategories, [
      { code: "CAT-Z", name: "分類CAT-Z", sortOrder: 9, isActive: false, ...auditColumns },
    ]);
    await insertEach(db, schema.analysisItemCategoryItems, [
      { categoryCode: "CAT-Z", itemId: "ITEM-B", createdBy: "EMP001", createdAt: now },
    ]);
    const body = (await (await get(`/?${PERIOD}&groupBy=itemCategory`)).json()) as any;
    const byKey = Object.fromEntries(body.rows.map((r: any) => [r.key ?? "null", r]));
    // CAT-Z(無効)の行は出ない。CAT-X は ITEM-A の 1,510 円(申請4件)
    expect(byKey["CAT-Z"]).toBeUndefined();
    expect(byKey["CAT-X"]).toMatchObject({ amount: 1510, quantity: 8, count: 4 });
    // 未分類は、ITEM-B(無効の分類だけに入る)の 600 円と雑品 400 円。申請は PR-1・PR-3 の2件
    expect(byKey["null"]).toMatchObject({ name: "未分類", amount: 1000, quantity: 4, count: 2 });
    expect(body.totals).toMatchObject({ amount: 2510, quantity: 12, count: 5 });
  });
});
