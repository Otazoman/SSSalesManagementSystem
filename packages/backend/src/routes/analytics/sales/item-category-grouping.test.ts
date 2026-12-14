import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as schema from "../../../db/schema";
import { createDb } from "../../../platform/db/create-db";
import { analyticsSalesRouter as routerBase } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { seedSalesFixtures } from "./sales.test-fixtures";
import { auditColumns, insertEach } from "../common/analytics-test-fixtures";

// 売上・粗利の分析を「品目の分類」で集計する時の検査(合計は分類の行の和ではなく全体の集計から取る)
const router = asUserWithScreenPermissions(routerBase, ["analytics_sales"]);
const db = createDb(env.DB);

async function get(path: string) {
  const ctx = createExecutionContext();
  const res = await router.request(path, { method: "GET" }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

beforeEach(async () => {
  await db.delete(schema.analysisItemCategoryItems);
  await db.delete(schema.analysisItemCategories);
  await seedSalesFixtures(db);
});

describe("売上の分析: 品目の分類で集計", () => {
  it("分類が無い時は未分類の1行だけで、合計は品目別の合計と同じ(純売上・原価・粗利)", async () => {
    const period = "from=2026-01-01&to=2026-12-31";
    const byItem = (await (await get(`/?${period}&groupBy=item`)).json()) as any;
    const byCategory = (await (await get(`/?${period}&groupBy=itemCategory`)).json()) as any;
    expect(byCategory.groupBy).toBe("itemCategory");
    expect(byCategory.rows).toHaveLength(1);
    expect(byCategory.rows[0].name).toBe("未分類");
    expect(byCategory.totals).toEqual(byItem.totals);
  });

  it("1つの品目を2つの分類に入れても、合計は全体と同じ(分類の行の和は二重になる)", async () => {
    const period = "from=2026-01-01&to=2026-12-31";
    const overall = (await (await get(`/?${period}&groupBy=item`)).json()) as any;
    const items = overall.rows.map((r: any) => r.key).filter((k: string | null) => k !== null) as string[];
    expect(items.length).toBeGreaterThan(0);
    const target = items[0];
    await insertEach(db, schema.analysisItemCategories, [
      { code: "S-1", name: "分類1", sortOrder: 1, isActive: true, ...auditColumns },
      { code: "S-2", name: "分類2", sortOrder: 2, isActive: true, ...auditColumns },
    ]);
    await insertEach(db, schema.analysisItemCategoryItems, [
      { categoryCode: "S-1", itemId: target, createdBy: "EMP001", createdAt: new Date() },
      { categoryCode: "S-2", itemId: target, createdBy: "EMP001", createdAt: new Date() },
    ]);

    const byCategory = (await (await get(`/?${period}&groupBy=itemCategory`)).json()) as any;
    const s1 = byCategory.rows.find((r: any) => r.key === "S-1");
    const s2 = byCategory.rows.find((r: any) => r.key === "S-2");
    expect(s1).toBeDefined();
    expect(s2).toBeDefined();
    // 両方の分類に同じ品目の値が入る
    expect(s1.netSales).toBe(s2.netSales);
    expect(s1.grossProfit).toBe(s2.grossProfit);
    // 合計は全体の集計と一致する(行の和とは一致しない)
    expect(byCategory.totals).toEqual(overall.totals);
    const rowSum = byCategory.rows.reduce((sum: number, r: any) => sum + r.netSales, 0);
    expect(rowSum).toBeGreaterThan(overall.totals.netSales);
    // 件数も同じ: 両方の分類に同じ伝票が入り、合計は全体の伝票の数(行の件数の和より小さい)
    expect(s1.count).toBe(s2.count);
    expect(byCategory.totals.count).toBe(overall.totals.count);
    const countSum = byCategory.rows.reduce((sum: number, r: any) => sum + r.count, 0);
    expect(countSum).toBeGreaterThan(overall.totals.count);
    // 粗利 = 原価が分かる純売上 − 原価 が、分類の行ごとにも成り立つ
    for (const row of byCategory.rows) {
      expect(row.grossProfit).toBe(row.netSales - row.costUnknownSales - row.cost);
    }
  });

  it("無効(is_active = 0)の分類は数えない。無効の分類だけに入る品目は未分類に入る", async () => {
    const period = "from=2026-01-01&to=2026-12-31";
    const overall = (await (await get(`/?${period}&groupBy=item`)).json()) as any;
    const target = overall.rows.map((r: any) => r.key).find((k: string | null) => k !== null) as string;
    await insertEach(db, schema.analysisItemCategories, [
      { code: "S-OFF", name: "無効の分類", sortOrder: 1, isActive: false, ...auditColumns },
    ]);
    await insertEach(db, schema.analysisItemCategoryItems, [
      { categoryCode: "S-OFF", itemId: target, createdBy: "EMP001", createdAt: new Date() },
    ]);

    const byCategory = (await (await get(`/?${period}&groupBy=itemCategory`)).json()) as any;
    // 無効の分類の行は出ず、その品目は(他に分類が無いので)未分類に入る。未分類の行は全体と同じ
    expect(byCategory.rows.find((r: any) => r.key === "S-OFF")).toBeUndefined();
    expect(byCategory.rows).toHaveLength(1);
    expect(byCategory.rows[0].name).toBe("未分類");
    expect(byCategory.totals).toEqual(overall.totals);
  });
});
