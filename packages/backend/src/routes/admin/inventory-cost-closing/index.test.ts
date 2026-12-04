import { describe, it, expect, beforeEach } from "vitest";
import { inventoryCostClosingRouter } from "./index";
import { asUserWithScreenPermissions, seedUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import * as schema from "../../../db/schema";
import { eq } from "drizzle-orm";
import {
  addStockMove,
  clearInventoryCostTables,
  db,
  jst,
  postJson,
  seedMasters,
  seedPurchase,
  send,
} from "../../../../test/support/inventory-cost-closing";

// 在庫の月次の締めの API(締め・締め直し・状況・明細・期首の単価の CSV)と権限
// 計算そのものは inventory-cost-closing.calc.test.ts で確かめる

const router = asUserWithScreenPermissions(inventoryCostClosingRouter, ["accounting_inventory_cost_closing"]);

async function getJson(path: string) {
  const res = await send(router, path);
  return { res, body: (await res.json()) as any };
}

async function post(path: string, body: unknown) {
  const res = await send(router, path, postJson(body));
  return { res, body: (await res.json()) as any };
}

async function uploadCsv(csv: string, path = "/opening-costs/bulk-register") {
  const form = new FormData();
  form.append("file", new File([csv], "opening.csv", { type: "text/csv" }));
  const res = await send(router, path, { method: "POST", body: form });
  return { res, body: (await res.json()) as any };
}

beforeEach(async () => {
  await clearInventoryCostTables();
  await seedMasters();
  await addStockMove("S-A-1", "ITEM-A", 10, jst("2025-09-15"));
  await seedPurchase("PR-SEP-A", jst("2025-09-20"), "PURCHASE", [{ itemId: "ITEM-A", quantity: 10, unitPrice: 200 }]);
});

describe("締めの状況(GET /status)", () => {
  it("まだ何も締めていない時は、締めた月が無く、次に締める月も無い。締められるのは今月の前月まで", async () => {
    const { res, body } = await getJson("/status");
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ hasClosing: false, latestClosedMonth: null, nextMonth: null, closings: [], warningCount: 0 });
    expect(body.closableUntilMonth).toMatch(/^\d{4}-\d{2}$/);
    expect(body.currentMonth > body.closableUntilMonth).toBe(true);
    expect(body.openingCosts).toEqual({ csvCount: 0, autoCount: 0 });
  });

  it("締めた後は、締めた月の一覧と次に締める月(翌月)が分かる", async () => {
    await post("/close", { month: "2025-10" });
    const { body } = await getJson("/status");
    expect(body).toMatchObject({ hasClosing: true, latestClosedMonth: "2025-10", nextMonth: "2025-11", warningCount: 0 });
    expect(body.closings).toHaveLength(1);
    expect(body.closings[0]).toMatchObject({ month: "2025-10", closedBy: expect.any(String), warning: false });
    expect(body.openingCosts.autoCount).toBe(1);
  });
});

describe("締める(POST /close)の順序", () => {
  it("今月・未来の月は締められない", async () => {
    const { res, body } = await post("/close", { month: "2099-01" });
    expect(res.status).toBe(400);
    expect(body.message).toContain("今月より前");
  });

  it("月を飛ばして締められない(締めた後は翌月だけ)", async () => {
    await post("/close", { month: "2025-10" });
    const { res, body } = await post("/close", { month: "2025-12" });
    expect(res.status).toBe(400);
    expect(body.message).toContain("2025-11");
  });

  it("締め済みの月は、締めでは締め直せない", async () => {
    await post("/close", { month: "2025-10" });
    expect((await post("/close", { month: "2025-10" })).res.status).toBe(400);
  });

  it("月の形式が不正なら 400", async () => {
    expect((await post("/close", { month: "2025-1" })).res.status).toBe(400);
    expect((await post("/close", { month: "2025-13" })).res.status).toBe(400);
  });

  it("締めの結果は、処理した月と次の月(無し)・完了を返す", async () => {
    const { res, body } = await post("/close", { month: "2025-10" });
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ success: true, processedMonths: ["2025-10"], nextMonth: null, done: true });
    expect(body.message).toContain("2025-10");
  });
});

describe("締め直し(POST /reclose)", () => {
  it("締めた月でなければ 400", async () => {
    await post("/close", { month: "2025-10" });
    expect((await post("/reclose", { fromMonth: "2025-11" })).res.status).toBe(400);
  });

  it("一度に最大12か月を計算し、続きは nextMonth から呼ぶ(done になるまで)", async () => {
    // 2025-01 から 14 か月を締める(一度に計算するのは12か月まで)
    const months = [
      ...Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, "0")}`),
      "2026-01",
      "2026-02",
    ];
    for (const month of months) {
      expect((await post("/close", { month })).res.status).toBe(200);
    }
    const first = await post("/reclose", { fromMonth: "2025-01" });
    expect(first.res.status).toBe(200);
    expect(first.body.processedMonths).toHaveLength(12);
    expect(first.body).toMatchObject({ nextMonth: "2026-01", done: false });

    const second = await post("/reclose", { fromMonth: first.body.nextMonth });
    expect(second.body).toMatchObject({ processedMonths: ["2026-01", "2026-02"], nextMonth: null, done: true });
  });
});

describe("締めた後の仕入の変更の警告", () => {
  it("締めた後に、その月の仕入が更新されたら警告が付く", async () => {
    await post("/close", { month: "2025-10" });
    const closedAt = (await getJson("/status")).body.closings[0].closedAt as string;
    const after = new Date(new Date(closedAt).getTime() + 5000);
    await seedPurchase("PR-OCT-LATE", jst("2025-10-15"), "PURCHASE", [{ itemId: "ITEM-A", quantity: 1, unitPrice: 100 }], after);

    const { body } = await getJson("/status");
    expect(body.closings[0]).toMatchObject({ month: "2025-10", warning: true });
    expect(body.warningCount).toBe(1);
    expect((await getJson("/months/2025-10")).body.warning).toBe(true);
  });

  it("締めた後に別の月(11月)の仕入が更新されても、10月の警告は付かない", async () => {
    await post("/close", { month: "2025-10" });
    const closedAt = (await getJson("/status")).body.closings[0].closedAt as string;
    const after = new Date(new Date(closedAt).getTime() + 5000);
    await seedPurchase("PR-NOV-LATE", jst("2025-11-15"), "PURCHASE", [{ itemId: "ITEM-A", quantity: 1, unitPrice: 100 }], after);
    const { body } = await getJson("/status");
    expect(body.closings[0].warning).toBe(false);
    expect(body.warningCount).toBe(0);
  });

  it("締めた後に仕入を更新していなければ警告は付かない(締めた時刻より前の更新は対象外)", async () => {
    await db.update(schema.purchaseRecognitions).set({ updatedAt: jst("2025-09-25") }).where(eq(schema.purchaseRecognitions.id, "PR-SEP-A"));
    await post("/close", { month: "2025-10" });
    const { body } = await getJson("/status");
    expect(body.warningCount).toBe(0);
  });
});

describe("締めた月の明細(GET /months/:month)", () => {
  it("締めた月の品目ごとの行を、品目名つき・ページング付きで返す", async () => {
    await post("/close", { month: "2025-10" });
    const { res, body } = await getJson("/months/2025-10?page=1&limit=50");
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ month: "2025-10", closedBy: expect.any(String), warning: false });
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({ itemId: "ITEM-A", itemName: "品目A", openingQuantity: 10, openingValue: 2000 });
    expect(body.pagination).toMatchObject({ page: 1, limit: 50, total: 1, totalPages: 1 });
  });

  it("締めていない月は 404、形式が不正なら 400", async () => {
    expect((await getJson("/months/2025-10")).res.status).toBe(404);
    expect((await getJson("/months/2025-1x")).res.status).toBe(400);
  });
});

describe("期首の単価の CSV(取込・出力)", () => {
  it("取込は全行を確かめてから登録する。エラーは行番号つきで、何も登録しない", async () => {
    const csv = "itemId,unitCost\nITEM-A,300\nNO-ITEM,100\nITEM-SVC,100\nITEM-B,-1\n,50\nITEM-A,10\n";
    const { res, body } = await uploadCsv(csv);
    expect(res.status).toBe(400);
    expect(body.success).toBe(false);
    const message = body.message as string;
    expect(message).toContain("3行目: 品目コード NO-ITEM の品目が無いか、サービス品目です");
    expect(message).toContain("4行目: 品目コード ITEM-SVC の品目が無いか、サービス品目です");
    expect(message).toContain("5行目: unitCost(単価)は0以上の数値で入力してください");
    expect(message).toContain("6行目: itemId(品目コード)を入力してください");
    expect(message).toContain("7行目: 品目コード ITEM-A は2行目と重複しています");
    expect(await db.select().from(schema.itemOpeningCosts)).toHaveLength(0);
  });

  it("ヘッダーに itemId・unitCost が無い、またはデータ行が無いと 400", async () => {
    expect((await uploadCsv("code,price\nITEM-A,1\n")).res.status).toBe(400);
    expect((await uploadCsv("itemId,unitCost\n")).res.status).toBe(400);
  });

  it("正しい CSV は登録され、単価は CSV として残る(既にある AUTO の行は CSV で置き換える)", async () => {
    await post("/close", { month: "2025-10" });
    expect((await db.select().from(schema.itemOpeningCosts))[0]).toMatchObject({ itemId: "ITEM-A", source: "AUTO" });

    const { res, body } = await uploadCsv("itemId,unitCost\nITEM-A,350.5\nITEM-D,500\n");
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.message).toContain("2 件");
    expect(body.message).toContain("締め直し");
    const rows = Object.fromEntries((await db.select().from(schema.itemOpeningCosts)).map((r) => [r.itemId, r]));
    expect(rows["ITEM-A"]).toMatchObject({ unitCost: 350.5, source: "CSV" });
    expect(rows["ITEM-D"]).toMatchObject({ unitCost: 500, source: "CSV" });
  });

  it("一覧と CSV 出力は、取込んだ単価をそのまま読める形で返す", async () => {
    await uploadCsv("itemId,unitCost\nITEM-A,300\n");
    const list = await getJson("/opening-costs");
    expect(list.body).toEqual([expect.objectContaining({ itemId: "ITEM-A", itemName: "品目A", unitCost: 300, source: "CSV" })]);

    const res = await send(router, "/opening-costs/csv-download");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    const text = await res.text();
    expect(text).toContain("itemId");
    expect(text).toContain("ITEM-A");
    expect(text).toContain("300");
  });
});

describe("権限", () => {
  it("閲覧だけの権限の利用者は、状況と明細は見られるが、締め・締め直し・CSV の取込はできない(403)", async () => {
    const cookie = await seedUserWithScreenPermissions("user-readonly", ["accounting_inventory_cost_closing:read"], "role-readonly");
    const get = await send(inventoryCostClosingRouter, "/status", {}, cookie);
    expect(get.status).toBe(200);

    const close = await send(inventoryCostClosingRouter, "/close", postJson({ month: "2025-10" }), cookie);
    expect(close.status).toBe(403);
    const reclose = await send(inventoryCostClosingRouter, "/reclose", postJson({ fromMonth: "2025-10" }), cookie);
    expect(reclose.status).toBe(403);

    const form = new FormData();
    form.append("file", new File(["itemId,unitCost\nITEM-A,1\n"], "x.csv", { type: "text/csv" }));
    const csv = await send(inventoryCostClosingRouter, "/opening-costs/bulk-register", { method: "POST", body: form }, cookie);
    expect(csv.status).toBe(403);
    expect(await db.select().from(schema.itemMonthlyCosts)).toHaveLength(0);
  });
});
