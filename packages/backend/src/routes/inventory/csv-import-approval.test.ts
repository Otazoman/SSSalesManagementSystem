import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import { stockReceiptsRouter as receiptsBase } from "./receipts/index";
import { stockShipmentsRouter as shipmentsBase } from "./shipments/index";
import { stockAuditsRouter as auditsBase } from "./audits/index";
import { stockReturnsRouter as returnsBase } from "./returns/index";
import { stockDisposalsRouter as disposalsBase } from "./disposals/index";
import { seedFixtures } from "../../../test/support/fixtures";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { csvApprovalImportMessage } from "../../platform/csv/csv-approval-import";

// TSK-023 段階2: 承認が有効な間の在庫の CSV 一括登録。
// 以前は 400 で断っていたが、今は伝票を createX() の通常の経路で作る(UNAPPROVED・承認申請を同じ batch で作る)。
// 在庫は承認されるまで動かない。承認の判定は会社設定(KV の config)の is_*_approval_enabled を見る。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
const db = drizzle(env.DB, { schema });
const now = new Date("2026-11-15T00:00:00Z");
const APPLICANT_ID = "applicant-1";

// 在庫の既存数量(STOCK1 の quantity)。承認が有効な間は、CSV の取込の前後で変わらないこと
const STOCK_BEFORE = 10;

type ImportCase = {
  label: string;
  router: ReturnType<typeof asUserWithScreenPermissions<any>>;
  flag: string;
  /** 伝票(ヘッダ)のテーブル。1件の取込で1行できる */
  table: { id: any; status: any };
  /** 承認申請の対象種別(伝票ごとの承認フローの targetType) */
  targetType: "inventory_stock" | "inventory_audit";
  csv: string;
  /** 承認が無い時の取込後の在庫数量の合計 */
  stockAfterApproved: number;
  /** 承認が無い時の完了メッセージ */
  approvedMessage: string;
};

const cases: Record<string, ImportCase> = {
  receipts: {
    label: "入庫",
    router: asUserWithScreenPermissions(receiptsBase, INVENTORY_SCREEN_RESOURCES, APPLICANT_ID),
    flag: "is_receiving_approval_enabled",
    table: schema.itemReceiptHeaders,
    targetType: "inventory_stock",
    csv: "receivedDate,itemId,warehouseId,locationId,quantity\n2026-11-15,ITEM1,WH1,LOC1,3\n",
    stockAfterApproved: STOCK_BEFORE + 3,
    approvedMessage: "CSVから 1 件の入庫を登録しました",
  },
  shipments: {
    label: "出庫",
    router: asUserWithScreenPermissions(shipmentsBase, INVENTORY_SCREEN_RESOURCES, APPLICANT_ID),
    flag: "is_shipping_approval_enabled",
    table: schema.itemShipmentHeaders,
    targetType: "inventory_stock",
    csv: "shippedDate,locationId,itemId,quantity\n2026-11-15,LOC1,ITEM1,3\n",
    stockAfterApproved: STOCK_BEFORE - 3,
    approvedMessage: "CSVから 1 件の出庫を登録しました",
  },
  audits: {
    label: "棚卸",
    router: asUserWithScreenPermissions(auditsBase, INVENTORY_SCREEN_RESOURCES, APPLICANT_ID),
    flag: "is_inventory_approval_enabled",
    table: schema.stockAudits,
    targetType: "inventory_audit",
    csv: "itemId,warehouseId,locationId,countedQuantity\nITEM1,WH1,LOC1,8\n",
    stockAfterApproved: 8,
    approvedMessage: "CSVから 1 件の棚卸を登録しました",
  },
  returns: {
    label: "返品",
    router: asUserWithScreenPermissions(returnsBase, INVENTORY_SCREEN_RESOURCES, APPLICANT_ID),
    flag: "is_return_approval_enabled",
    table: schema.stockReturns,
    targetType: "inventory_stock",
    csv: "itemId,warehouseId,locationId,direction,quantity,returnDate\nITEM1,WH1,LOC1,OUTBOUND,3,2026-11-15\n",
    stockAfterApproved: STOCK_BEFORE - 3,
    approvedMessage: "CSVから 1 件の返品を登録しました",
  },
  disposals: {
    label: "廃棄",
    router: asUserWithScreenPermissions(disposalsBase, INVENTORY_SCREEN_RESOURCES, APPLICANT_ID),
    flag: "is_disposal_approval_enabled",
    table: schema.stockDisposals,
    targetType: "inventory_stock",
    csv: "itemId,warehouseId,locationId,quantity\nITEM1,WH1,LOC1,3\n",
    stockAfterApproved: STOCK_BEFORE - 3,
    approvedMessage: "CSVから 1 件の廃棄を登録しました",
  },
};

async function postBulkRegister(c: ImportCase, csv: string = c.csv) {
  const ctx = createExecutionContext();
  const res = await c.router.request(
    "/bulk-register",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csvData: csv }),
    },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function stockTotal() {
  const rows = await db.select().from(schema.stocks);
  return rows.reduce((sum, r) => sum + Number(r.quantity), 0);
}

beforeEach(async () => {
  await db.delete(schema.stockTransactions);
  await db.delete(schema.stocks);
  await db.delete(schema.itemReceiptItems);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.itemShipmentItems);
  await db.delete(schema.itemShipmentHeaders);
  await db.delete(schema.stockAudits);
  await db.delete(schema.stockDisposals);
  await db.delete(schema.stockReturns);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.delete("config");

  // 申請者 applicant-1・承認者 approver-1・在庫の承認フロー(test/fixtures/inventory-approval)
  await seedFixtures(db, "inventory-approval");

  await db.insert(schema.units).values({ code: "PCS", name: "個", createdBy: APPLICANT_ID, createdAt: now, updatedBy: APPLICANT_ID, updatedAt: now });
  await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", createdBy: APPLICANT_ID, createdAt: now, updatedBy: APPLICANT_ID, updatedAt: now });
  await db.insert(schema.items).values({ id: "ITEM1", name: "テスト品目", baseUnitCode: "PCS", accountCode: "ACC1", createdBy: APPLICANT_ID, createdAt: now, updatedBy: APPLICANT_ID, updatedAt: now });
  await db.insert(schema.warehouses).values({ id: "WH1", name: "本社倉庫", createdBy: APPLICANT_ID, createdAt: now, updatedBy: APPLICANT_ID, updatedAt: now });
  await db.insert(schema.locations).values({ id: "LOC1", warehouseId: "WH1", name: "A-1", createdBy: APPLICANT_ID, createdAt: now, updatedBy: APPLICANT_ID, updatedAt: now });
  await db.insert(schema.stocks).values({
    id: "STOCK1",
    itemId: "ITEM1",
    warehouseId: "WH1",
    locationId: "LOC1",
    lotNumber: "NONE",
    accountCode: "ACC1",
    qualityStatus: "NORMAL",
    quantity: STOCK_BEFORE,
    updatedAt: now,
  });
});

describe("在庫の CSV 一括登録: 承認が有効な間は、伝票を未承認で作り承認を申請する(在庫は動かさない)", () => {
  for (const [key, c] of Object.entries(cases)) {
    it(`${c.label}(${key}): ${c.flag} が有効なら 200・伝票は UNAPPROVED・承認申請が PENDING で1件できる・在庫は動かない`, async () => {
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({ [c.flag]: true }));

      const res = await postBulkRegister(c);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(true);
      expect(body.message).toBe(csvApprovalImportMessage(1, "pending"));

      const docs = await db.select().from(c.table);
      expect(docs).toHaveLength(1);
      expect(docs[0].status).toBe("UNAPPROVED");

      const requests = await db
        .select()
        .from(schema.masterApprovalRequests)
        .where(
          and(
            eq(schema.masterApprovalRequests.targetType, c.targetType),
            eq(schema.masterApprovalRequests.targetId, docs[0].id),
          ),
        );
      expect(requests).toHaveLength(1);
      expect(requests[0].status).toBe("PENDING");

      expect(await stockTotal()).toBe(STOCK_BEFORE);
      expect(await db.select().from(schema.stockTransactions)).toHaveLength(0);
    });

    it(`${c.label}(${key}): ${c.flag} が無い時は従来どおり承認済みで在庫に反映する`, async () => {
      const res = await postBulkRegister(c);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(true);
      expect(body.message).toBe(c.approvedMessage);

      const docs = await db.select().from(c.table);
      expect(docs).toHaveLength(1);
      expect(docs[0].status).toBe("APPROVED");
      expect(await stockTotal()).toBe(c.stockAfterApproved);

      const pending = await db
        .select()
        .from(schema.masterApprovalRequests)
        .where(eq(schema.masterApprovalRequests.status, "PENDING"));
      expect(pending).toHaveLength(0);
    });

    it(`${c.label}(${key}): ${c.flag} が有効でも承認フローが無いと 400 で、伝票も在庫も書かれない`, async () => {
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({ [c.flag]: true }));
      await db.delete(schema.approvalFlowSteps);
      await db.delete(schema.approvalFlows);

      const res = await postBulkRegister(c);
      expect(res.status).toBe(400);
      expect(await db.select().from(c.table)).toHaveLength(0);
      expect(await stockTotal()).toBe(STOCK_BEFORE);
    });
  }
});

// 入庫・出庫は、倉庫の種別(自社 INTERNAL / 外部 EXTERNAL)で承認フラグを選ぶ(画面と同じ)。
// 1回の取込で両方の倉庫の伝票を作った時、完了メッセージは「承認申請中の件数」と「承認なしで反映した件数」を分けて伝える
describe("承認フラグが倉庫の種別で違う時、完了メッセージは承認申請中と承認なしの件数を分けて伝える", () => {
  async function insertExternalWarehouse() {
    await db.insert(schema.warehouses).values({ id: "WH2", name: "外部倉庫", warehouseType: "EXTERNAL", createdBy: APPLICANT_ID, createdAt: now, updatedBy: APPLICANT_ID, updatedAt: now });
    await db.insert(schema.locations).values({ id: "LOC2", warehouseId: "WH2", name: "B-1", createdBy: APPLICANT_ID, createdAt: now, updatedBy: APPLICANT_ID, updatedAt: now });
  }

  it("入庫: 自社倉庫の伝票は承認なしで反映し、外部倉庫の伝票は承認を申請する", async () => {
    await insertExternalWarehouse();
    // 自社入庫の承認は OFF、外部倉庫の入荷実績の承認は ON
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_receiving_result_approval_enabled: true }));
    const csv = "headerId,receivedDate,itemId,warehouseId,locationId,quantity\nH-INTERNAL,2026-11-15,ITEM1,WH1,LOC1,3\nH-EXTERNAL,2026-11-15,ITEM1,WH2,LOC2,4\n";

    const res = await postBulkRegister(cases.receipts, csv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.message).toBe(`${csvApprovalImportMessage(1, "pending")} 1件は承認なしで反映しました。`);

    const docs = await db.select().from(schema.itemReceiptHeaders);
    expect(docs.map((d) => d.status).sort()).toEqual(["APPROVED", "UNAPPROVED"]);
    // 承認なしの自社の入庫(3)だけ在庫に反映する
    expect(await stockTotal()).toBe(STOCK_BEFORE + 3);
  });

  it("出庫: 自社倉庫の伝票は承認なしで反映し、外部倉庫の伝票は承認を申請する", async () => {
    await insertExternalWarehouse();
    await db.insert(schema.stocks).values({
      id: "STOCK2",
      itemId: "ITEM1",
      warehouseId: "WH2",
      locationId: "LOC2",
      lotNumber: "NONE",
      accountCode: "ACC1",
      qualityStatus: "NORMAL",
      quantity: STOCK_BEFORE,
      updatedAt: now,
    });
    // 自社出庫の承認は OFF、外部倉庫の出荷実績の承認は ON
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_shipping_result_approval_enabled: true }));
    const csv = "headerId,shippedDate,locationId,itemId,quantity\nH-INTERNAL,2026-11-15,LOC1,ITEM1,3\nH-EXTERNAL,2026-11-15,LOC2,ITEM1,4\n";

    const res = await postBulkRegister(cases.shipments, csv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.message).toBe(`${csvApprovalImportMessage(1, "pending")} 1件は承認なしで反映しました。`);

    const docs = await db.select().from(schema.itemShipmentHeaders);
    expect(docs.map((d) => d.status).sort()).toEqual(["APPROVED", "UNAPPROVED"]);
    // 承認なしの自社の出庫(3)だけ在庫から減る。外部倉庫の出庫は承認されるまで動かない
    expect(await stockTotal()).toBe(STOCK_BEFORE + STOCK_BEFORE - 3);
  });
});
