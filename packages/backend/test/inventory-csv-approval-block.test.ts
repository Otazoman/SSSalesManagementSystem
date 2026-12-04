import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import * as schema from "../src/db/schema";
import { IMPORT_ENDPOINTS, postCsv, sampleCsv } from "./support/csv-import";
import { importPrerequisitesBefore, newRows, rowSnapshot, seedImportBaseline } from "./support/csv-approval-prerequisites";

/**
 * TSK-016 / TSK-023 段階2: 在庫の CSV 取込は、承認機能が有効な間も取り込める。
 * 伝票は通常の作成の経路で未承認(UNAPPROVED)で作られ、承認の申請(PENDING)が同じ batch で作られる。在庫は承認されるまで動かない。
 * (入庫・出庫は倉庫の種別で承認フラグが変わるため、混在の場合のメッセージは src/routes/inventory/csv-import-approval.test.ts を参照)
 */
const db = drizzle(env.DB, { schema });

const CASES: Array<{
  file: string;
  flag: string;
  table: any;
  /** 承認申請の対象種別 */
  targetType: "inventory_stock" | "inventory_audit";
}> = [
  { file: "stock_receipts_import_sample.csv", flag: "is_receiving_approval_enabled", table: schema.itemReceiptHeaders, targetType: "inventory_stock" },
  { file: "stock_shipments_import_sample.csv", flag: "is_shipping_approval_enabled", table: schema.itemShipmentHeaders, targetType: "inventory_stock" },
  { file: "stock_audits_import_sample.csv", flag: "is_inventory_approval_enabled", table: schema.stockAudits, targetType: "inventory_audit" },
  { file: "stock_disposals_import_sample.csv", flag: "is_disposal_approval_enabled", table: schema.stockDisposals, targetType: "inventory_stock" },
  { file: "stock_returns_import_sample.csv", flag: "is_return_approval_enabled", table: schema.stockReturns, targetType: "inventory_stock" },
];

/** 在庫の数量の合計。承認が有効な間は、CSV の取込の前後で変わらないこと */
async function stockTotal() {
  const rows = await db.select().from(schema.stocks);
  return rows.reduce((sum, r) => sum + Number(r.quantity), 0);
}

beforeEach(async () => {
  await seedImportBaseline();
});

afterEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
});

describe("TSK-016 / TSK-023: 在庫の CSV 取込は、承認機能が有効な間は未承認で作り、承認を申請する(在庫は動かさない)", () => {
  for (const { file, flag, table, targetType } of CASES) {
    it(`${file}: ${flag} が有効なら 200・伝票は UNAPPROVED・承認申請が PENDING・在庫は動かない`, async () => {
      // 品目・倉庫・ロケーション・在庫(前の在庫の取込まで)を承認 OFF で用意する
      await importPrerequisitesBefore(file);
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({ [flag]: true }));
      const stockBefore = await stockTotal();
      const docsBefore = await rowSnapshot(table);

      const ep = IMPORT_ENDPOINTS[file];
      const { status, body } = await postCsv(ep.url, sampleCsv(file), !!ep.json);
      expect(status, JSON.stringify(body)).toBe(200);
      expect((body as { success: boolean }).success).toBe(true);

      const docs = newRows(docsBefore, await rowSnapshot(table));
      expect(docs.length, "取り込んだ伝票が1件も無い").toBeGreaterThan(0);
      expect(new Set(docs.map((d) => d.status))).toEqual(new Set(["UNAPPROVED"]));

      for (const doc of docs) {
        const requests = await db
          .select()
          .from(schema.masterApprovalRequests)
          .where(
            and(
              eq(schema.masterApprovalRequests.targetType, targetType),
              eq(schema.masterApprovalRequests.targetId, doc.id as string),
            ),
          );
        expect(requests.map((r) => r.status), `伝票 ${doc.id} の承認申請`).toEqual(["PENDING"]);
      }

      expect(await stockTotal()).toBe(stockBefore);
    });
  }
});
