import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { Env } from "../../../types/env";
import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { PurchaseRecognitionCsvService } from "./purchase-recognition-csv.service";
import type { AppContext } from "../../../platform/http/app-context";
import { createTestRequestScope } from "../../../platform/http/request-scope.test-helper";

const db = drizzle(env.DB, { schema });
const now = new Date();

function buildTestApp() {
  return new Hono<{ Bindings: Env }>();
}

async function withContext<T>(fn: (c: AppContext) => Promise<T>): Promise<T> {
  const app = buildTestApp();
  let result!: T;
  let caughtError: unknown;
  app.get("/run", async (c) => {
    try {
      result = await fn(c);
    } catch (err) {
      caughtError = err;
    }
    return c.json({});
  });
  const ctx = createExecutionContext();
  await app.request("/run", {}, env, ctx);
  await waitOnExecutionContext(ctx);
  if (caughtError) throw caughtError;
  return result;
}

beforeEach(async () => {
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.partners);
  await db.delete(schema.users);

  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({
    id: "P-1",
    name: "仕入先1",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
});

describe("PurchaseRecognitionCsvService: エクスポート・インポートの往復", () => {
  it("エクスポートしたCSVを再インポートすると同じ内容が復元される", async () => {
    await db.insert(schema.purchaseRecognitions).values({
      id: "SR-CSV-1",
      partnerId: "P-1",
      recognitionDate: now,
      status: "APPROVED",
      documentType: "PURCHASE",
      totalAmount: 11000,
      taxAmount: 1000,
      paymentStatus: "UNPAID",
      purchasePersonEmployeeNumber: "EMP001",
      inputPersonEmployeeNumber: "EMP001",
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    await db.insert(schema.purchaseRecognitionItems).values({
      id: "SR-CSV-1-ITEM-1",
      purchaseRecognitionId: "SR-CSV-1",
      itemId: "ITEM-1",
      itemName: "品目A",
      quantity: 1,
      unitPrice: 10000,
      amount: 10000,
      sortOrder: 0,
    });

    const csvText = await withContext((c) => {
      const service = new PurchaseRecognitionCsvService(new PurchaseRecognitionRepository(c.env.DB), createTestRequestScope(env));
      return service.exportCsv();
    });
    expect(csvText).toContain("SR-CSV-1");
    expect(csvText).toContain("品目A");

    // 一度全削除してから再インポートし、完全に復元されることを確認する
    await db.delete(schema.purchaseRecognitionItems);
    await db.delete(schema.purchaseRecognitions);

    const file = new File([csvText], "export.csv", { type: "text/csv" });
    const importResult = await withContext((c) => {
      const service = new PurchaseRecognitionCsvService(new PurchaseRecognitionRepository(c.env.DB), createTestRequestScope(env));
      return service.bulkImportCsv(file);
    });
    expect(importResult.success).toBe(true);

    const recognitions = await db
      .select()
      .from(schema.purchaseRecognitions)
      .where(eq(schema.purchaseRecognitions.id, "SR-CSV-1"));
    expect(recognitions).toHaveLength(1);
    expect(recognitions[0].totalAmount).toBe(11000);
    expect(recognitions[0].documentType).toBe("PURCHASE");

    const items = await db
      .select()
      .from(schema.purchaseRecognitionItems)
      .where(eq(schema.purchaseRecognitionItems.purchaseRecognitionId, "SR-CSV-1"));
    expect(items).toHaveLength(1);
    expect(items[0].itemName).toBe("品目A");
    expect(items[0].quantity).toBe(1);
    expect(items[0].unitPrice).toBe(10000);
  });
});

describe("PurchaseRecognitionCsvService: BUG-050 発注の仕入先との一致", () => {
  beforeEach(async () => {
    await db.insert(schema.partners).values({
      id: "P-2",
      name: "仕入先2",
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    await db.insert(schema.orders).values({
      id: "PO-CSV-1",
      partnerId: "P-1",
      orderDate: now,
      status: "APPROVED",
      totalAmount: 1100,
      taxAmount: 100,
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    await db.insert(schema.orderItems).values({
      id: "PO-CSV-1-ITEM-1",
      orderId: "PO-CSV-1",
      itemId: "ITEM-1",
      itemName: "品目A",
      quantity: 1,
      unitPrice: 1000,
      taxCategoryCode: "TAX_10",
      sortOrder: 0,
    });
  });

  afterEach(async () => {
    await db.delete(schema.purchaseRecognitionItems);
    await db.delete(schema.purchaseRecognitions);
    await db.delete(schema.orderItems);
    await db.delete(schema.orders);
  });

  const header =
    "id,partnerId,orderId,recognitionDate,status,documentType,totalAmount,taxAmount,itemId,itemName,sourceOrderItemId,quantity,unitPrice,taxCategoryCode";
  const importCsv = (rows: string[]) =>
    withContext((c) => {
      const service = new PurchaseRecognitionCsvService(new PurchaseRecognitionRepository(c.env.DB), createTestRequestScope(env));
      return service.bulkImportCsv(new File([[header, ...rows].join("\n")], "import.csv", { type: "text/csv" }));
    });

  it("発注の仕入先と異なる取引先の行があるとエラーになり、1件も取り込まれない", async () => {
    const rows = [
      "SR-OK,P-1,PO-CSV-1,2026-10-01,DRAFT,PURCHASE,1100,100,ITEM-1,品目A,PO-CSV-1-ITEM-1,1,1000,TAX_10",
      "SR-NG,P-2,PO-CSV-1,2026-10-01,DRAFT,PURCHASE,1100,100,ITEM-1,品目A,PO-CSV-1-ITEM-1,1,1000,TAX_10",
    ];
    await expect(importCsv(rows)).rejects.toThrow(/仕入先/);
    expect(await db.select().from(schema.purchaseRecognitions)).toHaveLength(0);
  });

  it("発注番号が空でも、明細の発注明細が別の仕入先のものならエラーになる", async () => {
    const rows = ["SR-NG,P-2,,2026-10-01,DRAFT,PURCHASE,1100,100,ITEM-1,品目A,PO-CSV-1-ITEM-1,1,1000,TAX_10"];
    await expect(importCsv(rows)).rejects.toThrow(/仕入先/);
  });

  it("発注の仕入先と同じ取引先なら取り込める", async () => {
    const rows = ["SR-OK,P-1,PO-CSV-1,2026-10-01,DRAFT,PURCHASE,1100,100,ITEM-1,品目A,PO-CSV-1-ITEM-1,1,1000,TAX_10"];
    const result = await importCsv(rows);
    expect(result.success).toBe(true);
    expect(await db.select().from(schema.purchaseRecognitions)).toHaveLength(1);
  });
});

// TSK-023: 承認機能が有効な間の CSV 取込。伝票は下書きで取り込み、下書き以外の既存の行は上書きできない(1件も書き込まない)
describe("TSK-023: 仕入の承認機能が有効な間の CSV 取込", () => {
  const header = "id,partnerId,orderId,recognitionDate,status,documentType,totalAmount,taxAmount,itemId,itemName,sourceOrderItemId,quantity,unitPrice,taxCategoryCode";
  const rowOf = (values: Record<string, string>) => header.split(",").map((h) => values[h] ?? "").join(",");
  const importCsv = (rows: string[]) =>
    withContext((c) => {
      const service = new PurchaseRecognitionCsvService(new PurchaseRecognitionRepository(c.env.DB), createTestRequestScope(env));
      return service.bulkImportCsv(new File([[header, ...rows].join("\n")], "import.csv", { type: "text/csv" }));
    });
  const enableApproval = () => env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_approval_enabled: true }));
  const recognitionOf = async (id: string) =>
    (await db.select().from(schema.purchaseRecognitions).where(eq(schema.purchaseRecognitions.id, id)))[0];

  beforeEach(async () => {
    await env.COMPANY_SETTINGS.delete("config");
  });

  afterEach(async () => {
    await env.COMPANY_SETTINGS.delete("config");
    await db.delete(schema.purchaseRecognitions);
  });

  it("承認が ON の時、新規の行は CSV の状態によらず下書きで取り込まれる", async () => {
    await enableApproval();
    const result = await importCsv([rowOf({ id: "SR-TSK023-1", partnerId: "P-1", recognitionDate: "2026-10-01", status: "APPROVED", documentType: "PURCHASE", totalAmount: "1100", taxAmount: "100" })]);
    expect(result.message).toContain("1件を下書きで取り込みました");
    expect((await recognitionOf("SR-TSK023-1"))?.status).toBe("DRAFT");
  });

  it("承認が ON の時、既存の下書きの行は CSV で上書きできる", async () => {
    await importCsv([rowOf({ id: "SR-TSK023-2", partnerId: "P-1", recognitionDate: "2026-10-01", status: "DRAFT", documentType: "PURCHASE", totalAmount: "1000", taxAmount: "0", memo: "旧" })]);
    await enableApproval();
    await importCsv([rowOf({ id: "SR-TSK023-2", partnerId: "P-1", recognitionDate: "2026-10-01", status: "APPROVED", documentType: "PURCHASE", totalAmount: "2200", taxAmount: "200", memo: "新" })]);
    const row = await recognitionOf("SR-TSK023-2");
    expect(row?.status).toBe("DRAFT");
    expect(row?.totalAmount).toBe(2200);
  });

  it("承認が ON の時、下書き以外の既存の行が1つでもあると、行ごとの誤りを返し1件も書き込まない", async () => {
    await importCsv([rowOf({ id: "SR-TSK023-3", partnerId: "P-1", recognitionDate: "2026-10-01", status: "APPROVED", documentType: "PURCHASE", totalAmount: "1100", taxAmount: "100" })]);
    await enableApproval();
    const rows = [
      rowOf({ id: "SR-TSK023-4", partnerId: "P-1", recognitionDate: "2026-10-01", status: "DRAFT", documentType: "PURCHASE", totalAmount: "1100", taxAmount: "100" }),
      rowOf({ id: "SR-TSK023-3", partnerId: "P-1", recognitionDate: "2026-10-01", status: "DRAFT", documentType: "PURCHASE", totalAmount: "5500", taxAmount: "500" }),
    ];
    await expect(importCsv(rows)).rejects.toThrow("3行目: 仕入「SR-TSK023-3」は承認済みのため");
    expect(await recognitionOf("SR-TSK023-4")).toBeUndefined();
    expect((await recognitionOf("SR-TSK023-3"))?.totalAmount).toBe(1100);
  });

  it("承認が OFF の時は、CSV の状態のまま取り込まれる(今までどおり)", async () => {
    await importCsv([rowOf({ id: "SR-TSK023-5", partnerId: "P-1", recognitionDate: "2026-10-01", status: "APPROVED", documentType: "PURCHASE", totalAmount: "1100", taxAmount: "100" })]);
    expect((await recognitionOf("SR-TSK023-5"))?.status).toBe("APPROVED");
  });
});

describe("PurchaseRecognitionCsvService: 取引先が空の行の取込(飛ばして報告する)", () => {
  const header = "id,partnerId,orderId,recognitionDate,status,documentType,totalAmount,taxAmount,itemId,itemName,sourceOrderItemId,quantity,unitPrice,taxCategoryCode";
  const rowOf = (id: string, partnerId: string) =>
    [id, partnerId, "", "2026-10-01", "DRAFT", "PURCHASE", "1100", "100", "", "", "", "", "", ""].join(",");
  const importCsv = (rows: string[]) =>
    withContext((c) => {
      const service = new PurchaseRecognitionCsvService(new PurchaseRecognitionRepository(c.env.DB), createTestRequestScope(env));
      return service.bulkImportCsv(new File([[header, ...rows].join("\n")], "import.csv", { type: "text/csv" }));
    });

  beforeEach(async () => {
    await env.COMPANY_SETTINGS.delete("config");
  });

  it("取引先が空の仕入は取り込まず、行番号と伝票IDを報告し、他の仕入は取り込む", async () => {
    const result = await importCsv([rowOf("SR-BP-1", "P-1"), rowOf("SR-BP-2", "")]);
    expect(result.message).toBe(
      "CSVから 1 件の仕入データ(総明細行数: 1行)をインポート・完全同期しました。取引先が空のため取り込まなかった行: 3行目(SR-BP-2)",
    );
    const rows = await db.select().from(schema.purchaseRecognitions);
    expect(rows.map((r) => r.id)).toEqual(["SR-BP-1"]);
  });
});
