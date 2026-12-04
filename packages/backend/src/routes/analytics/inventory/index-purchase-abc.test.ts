import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { analyticsInventoryRouter as analyticsInventoryRouterBase } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { audit, jst, resetPurchaseFixtures } from "./inventory-purchase.test-fixtures";

// 仕入を基準にした ABC 分析(GET /abc?basis=purchases)
const db = drizzle(env.DB, { schema });
const router = asUserWithScreenPermissions(analyticsInventoryRouterBase, ["analytics_inventory"]);

async function getJson(path: string) {
  const ctx = createExecutionContext();
  const res = await router.request(path, undefined, env, ctx);
  await waitOnExecutionContext(ctx);
  return { res, body: (await res.json()) as any };
}

beforeEach(() => resetPurchaseFixtures(db));

async function seedPurchaseAbc() {
  const recognition = (id: string, partnerId: string, documentType: string, status = "APPROVED", recognitionDate = "2026-11-15") => ({
    id,
    partnerId,
    recognitionDate: jst(recognitionDate),
    status,
    documentType,
    totalAmount: 0,
    taxAmount: 0,
    ...audit,
  });
  await db.insert(schema.purchaseRecognitions).values([
    recognition("PR-1", "S-1", "PURCHASE"),
    recognition("PR-2", "S-1", "RETURN"),
    recognition("PR-3", "S-2", "DISCOUNT"),
    recognition("PR-4", "S-2", "PURCHASE"),
    recognition("PR-DRAFT", "S-1", "PURCHASE", "DRAFT"),
    recognition("PR-OLD", "S-1", "PURCHASE", "APPROVED", "2026-10-31"),
  ]);
  const line = (id: string, purchaseRecognitionId: string, itemId: string | null, amount: number) => ({
    id,
    purchaseRecognitionId,
    itemId,
    itemName: itemId ?? "直接入力",
    quantity: 1,
    unitPrice: amount,
    amount,
  });
  await db.insert(schema.purchaseRecognitionItems).values([
    // 品目P: 仕入 700
    line("PRI-P1", "PR-1", "ITEM-P", 700),
    // 品目Q: 仕入 300 − 返品 100 = 純 200
    line("PRI-Q1", "PR-1", "ITEM-Q", 300),
    line("PRI-Q2", "PR-2", "ITEM-Q", 100),
    // 品目R: 仕入 100
    line("PRI-R1", "PR-4", "ITEM-R", 100),
    // 品目N: 仕入 1000 − 返品 1000 = 純 0(C の末尾)
    line("PRI-N1", "PR-1", "ITEM-N", 1000),
    line("PRI-N2", "PR-2", "ITEM-N", 1000),
    // 品目マスタに無い明細(集計の対象外として別に返す)
    line("PRI-NULL", "PR-4", null, 250),
    // 下書き・期間外は数えない
    line("PRI-DRAFT", "PR-DRAFT", "ITEM-P", 9999),
    line("PRI-OLD", "PR-OLD", "ITEM-P", 9999),
  ]);
}

async function seedSalesSameItem() {
  // 売上の伝票(品目P の売上 5000)。仕入を基準にした ABC には入らない
  await db.insert(schema.salesInvoices).values({
    id: "INV-X",
    partnerId: "S-1",
    invoiceDate: jst("2026-11-15"),
    status: "APPROVED",
    documentType: "SALE",
    totalAmount: 0,
    taxAmount: 0,
    ...audit,
  });
  await db.insert(schema.salesInvoiceItems).values({
    id: "SII-X",
    salesInvoiceId: "INV-X",
    itemId: "ITEM-P",
    itemName: "品目P",
    quantity: 1,
    unitPrice: 5000,
    amount: 5000,
  });
}

describe("GET /abc?basis=purchases(仕入を基準にした ABC 分析)", () => {
  it("純仕入(返品を差し引く)の多い順に並べ、累積比率で A・B・C に分ける。売上の伝票は含めない", async () => {
    await seedPurchaseAbc();
    await seedSalesSameItem();
    const { res, body } = await getJson("/abc?from=2026-11-01&to=2026-11-30&basis=purchases");
    expect(res.status).toBe(200);
    expect(body.basis).toBe("purchases");
    // 純仕入: P=700, Q=200, R=100, N=0(売上の 5000 は含めない)
    expect(body.rows.map((r: any) => r.itemId)).toEqual(["ITEM-P", "ITEM-Q", "ITEM-R", "ITEM-N"]);
    expect(body.rows.map((r: any) => r.classification)).toEqual(["A", "B", "C", "C"]);
    expect(body.rows.map((r: any) => r.cumulativeShare)).toEqual([0.7, 0.9, 1, 1]);
    expect(body.positiveNetTotal).toBe(1000);
    expect(body.rows.find((r: any) => r.itemId === "ITEM-P")).toMatchObject({ saleAmount: 700, netAmount: 700 });
    expect(body.rows.find((r: any) => r.itemId === "ITEM-Q")).toMatchObject({ saleAmount: 300, returnAmount: 100, netAmount: 200 });
  });

  it("仕入の値引(DISCOUNT)は純仕入から差し引く。品目が無い明細は対象外として件数と金額を返す", async () => {
    await seedPurchaseAbc();
    await db.insert(schema.purchaseRecognitionItems).values({
      id: "PRI-R-DISC",
      purchaseRecognitionId: "PR-3",
      itemId: "ITEM-R",
      itemName: "品目R",
      quantity: 1,
      unitPrice: 30,
      amount: 30,
    });
    const { body } = await getJson("/abc?from=2026-11-01&to=2026-11-30&basis=purchases");
    expect(body.rows.find((r: any) => r.itemId === "ITEM-R")).toMatchObject({ saleAmount: 100, discountAmount: 30, netAmount: 70 });
    expect(body.unassignedAmount).toBe(250);
    expect(body.unassignedCount).toBe(1);
  });

  it("基準を省略すると売上(sales)。基準が不正なら 400", async () => {
    await seedPurchaseAbc();
    await seedSalesSameItem();
    const { body } = await getJson("/abc?from=2026-11-01&to=2026-11-30");
    expect(body.basis).toBe("sales");
    expect(body.rows.find((r: any) => r.itemId === "ITEM-P")).toMatchObject({ saleAmount: 5000, netAmount: 5000 });
    expect((await getJson("/abc?from=2026-11-01&to=2026-11-30&basis=other")).res.status).toBe(400);
  });
});
