import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import * as logSchema from "../../../db/audit-schema";
import * as v from "valibot";
import { analyticsExtractRouter as analyticsExtractRouterBase } from "./index";
import { ExtractService, extractTooManyRowsMessage } from "./extract.service";
import type { RequestScope } from "../../../platform/http/request-scope";
import { asUserWithScreenPermissions, seedUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { extractPreviewResponseSchema, EXTRACT_CSV_MAX_ROWS, EXTRACT_PREVIEW_LIMIT } from "shared/analytics/extract";
import { columnsOf } from "./extract-columns";

// 伝票データの抽出のテスト。画面の権限(analytics_extract の read)を持つユーザーとして呼ぶ。
// 応答の検査(ENABLE_RESPONSE_VALIDATION)も同時に働くため、応答の形が shared の定義と合わないと失敗する。
const analyticsExtractRouter = asUserWithScreenPermissions(analyticsExtractRouterBase, ["analytics_extract"]);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const logDb = drizzle(env.DB_LOG, { schema: logSchema });

const now = new Date("2026-11-10T00:00:00+09:00");
/** JST の日付(YYYY-MM-DD)の0時 */
const jst = (ymd: string) => new Date(`${ymd}T00:00:00+09:00`);
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

async function get(path: string, env: unknown = validatingEnv) {
  const ctx = createExecutionContext();
  const res = await analyticsExtractRouter.request(path, {}, env as never, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function seedBase() {
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "emp001@example.com",
    name: "テスト",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.units).values({ code: "EA", name: "個", ...audit });
  await db.insert(schema.partners).values([
    { id: "P-1", name: "得意先1", type: "CUSTOMER", ...audit },
    { id: "P-2", name: "得意先2", type: "CUSTOMER", ...audit },
    { id: "P-3", name: "仕入先3", type: "SUPPLIER", ...audit },
  ]);
  await db.insert(schema.items).values([
    { id: "ITEM-1", name: "品目A", baseUnitCode: "EA", ...audit },
    { id: "ITEM-2", name: "品目B", baseUnitCode: "EA", ...audit },
  ]);
}

async function seedSalesInvoices() {
  await db.insert(schema.salesInvoices).values([
    { id: "SI-1", title: "売上1", partnerId: "P-1", invoiceDate: jst("2026-11-05"), status: "APPROVED", totalAmount: 250, taxAmount: 25, salesPersonEmployeeNumber: "EMP001", ...audit },
    { id: "SI-2", title: "売上2", partnerId: "P-2", invoiceDate: jst("2026-11-06"), status: "DRAFT", totalAmount: 300, taxAmount: 30, ...audit },
    { id: "SI-3", title: "売上3", partnerId: "P-1", invoiceDate: jst("2026-11-20"), status: "APPROVED", totalAmount: 100, taxAmount: 10, ...audit },
    // 明細の無い売上(LEFT JOIN で1行出る)
    { id: "SI-4", title: "売上4", partnerId: "P-1", invoiceDate: jst("2026-11-07"), status: "APPROVED", totalAmount: 0, taxAmount: 0, ...audit },
  ]);
  await db.insert(schema.salesInvoiceItems).values([
    { id: "SII-1", salesInvoiceId: "SI-1", itemId: "ITEM-1", itemName: "品目A", quantity: 2, unitPrice: 100, amount: 200, unitCode: "EA", taxCategoryCode: "TAX_10", sortOrder: 0 },
    { id: "SII-2", salesInvoiceId: "SI-1", itemId: "ITEM-2", itemName: "品目B", quantity: 1, unitPrice: 50, amount: 50, unitCode: "EA", sortOrder: 1, memo: "明細備考" },
    { id: "SII-3", salesInvoiceId: "SI-2", itemId: "ITEM-2", itemName: "品目B", quantity: 3, unitPrice: 100, amount: 300, unitCode: "EA", sortOrder: 0 },
    { id: "SII-4", salesInvoiceId: "SI-3", itemId: "ITEM-1", itemName: "品目A", quantity: 1, unitPrice: 100, amount: 100, unitCode: "EA", sortOrder: 0 },
  ]);
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.items);
  await db.delete(schema.units);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await logDb.delete(logSchema.auditLogs);
  await seedBase();
});

describe("伝票データの抽出(プレビュー): 売上", () => {
  beforeEach(seedSalesInvoices);

  it("期間で絞り、明細1行ごとに出す(明細の無い売上は1行で明細は空)", async () => {
    const res = await get("/?type=sales_invoices&from=2026-11-01&to=2026-11-10");
    expect(res.status).toBe(200);
    const body = v.parse(extractPreviewResponseSchema, await res.json());
    // SI-1 の2明細 + SI-2 の1明細 + SI-4 の1行(明細なし)。SI-3(11/20)は範囲の外
    expect(body.totalCount).toBe(4);
    expect(body.rows.map((r) => `${r.documentId}/${r.lineNo ?? "-"}`)).toEqual(["SI-1/1", "SI-1/2", "SI-2/1", "SI-4/-"]);
    expect(body.previewLimit).toBe(EXTRACT_PREVIEW_LIMIT);
  });

  it("行の値は見出しと同じキーで、取引先名・品目名・金額・日付(JST)を出す", async () => {
    const body = v.parse(extractPreviewResponseSchema, await (await get("/?type=sales_invoices&from=2026-11-05&to=2026-11-05")).json());
    expect(body.columns.map((c) => c.label).slice(0, 5)).toEqual(["伝票番号", "日付", "取引先コード", "取引先名", "状態"]);
    expect(body.rows[0]).toMatchObject({
      documentId: "SI-1",
      documentDate: "2026-11-05",
      partnerId: "P-1",
      partnerName: "得意先1",
      status: "APPROVED",
      personEmployeeNumber: "EMP001",
      lineNo: 1,
      itemId: "ITEM-1",
      itemName: "品目A",
      quantity: 2,
      unitPrice: 100,
      amount: 200,
      taxCategoryCode: "TAX_10",
    });
    expect(body.rows[1]).toMatchObject({ lineNo: 2, itemId: "ITEM-2", memo: null, lineMemo: "明細備考" });
  });

  it("取引先で絞る", async () => {
    const body = v.parse(extractPreviewResponseSchema, await (await get("/?type=sales_invoices&partnerId=P-2")).json());
    expect(body.totalCount).toBe(1);
    expect(body.rows[0]).toMatchObject({ documentId: "SI-2", partnerName: "得意先2" });
  });

  it("品目で絞る(その品目の明細の行だけ残す)", async () => {
    const body = v.parse(extractPreviewResponseSchema, await (await get("/?type=sales_invoices&from=2026-11-01&to=2026-11-10&itemId=ITEM-1")).json());
    expect(body.rows.map((r) => r.documentId)).toEqual(["SI-1"]);
    expect(body.totalCount).toBe(1);
  });

  it("状態で絞る(伝票の状態)", async () => {
    const body = v.parse(extractPreviewResponseSchema, await (await get("/?type=sales_invoices&status=DRAFT")).json());
    expect(body.rows.map((r) => r.documentId)).toEqual(["SI-2"]);
  });

  it("種類の状態に無い値は 400", async () => {
    const res = await get("/?type=sales_invoices&status=LOST");
    expect(res.status).toBe(400);
  });

  it("日付の形が不正・種類が不明は 400", async () => {
    expect((await get("/?type=sales_invoices&from=2026/11/01")).status).toBe(400);
    expect((await get("/?type=unknown_type")).status).toBe(400);
    expect((await get("/")).status).toBe(400);
  });

  it("実在しない日付(2026-02-30・2026-13-01)と、開始日が終了日より後の時は 400。空の値は未指定として 200", async () => {
    expect((await get("/?type=sales_invoices&from=2026-02-30")).status).toBe(400);
    expect((await get("/?type=sales_invoices&to=2026-13-01")).status).toBe(400);
    const reversed = await get("/?type=sales_invoices&from=2026-11-10&to=2026-11-01");
    expect(reversed.status).toBe(400);
    expect(((await reversed.json()) as { message: string }).message).toBe("開始日は終了日以前にしてください");
    expect((await get("/?type=sales_invoices&from=&to=")).status).toBe(200);
    expect((await get("/?type=sales_invoices&from=2026-11-10&to=2026-11-10")).status).toBe(200);
  });

  it("プレビューは先頭100行まで。総件数は全体の数", async () => {
    for (let i = 0; i < 105; i++) {
      const id = `SIX-${String(i).padStart(3, "0")}`;
      await db.insert(schema.salesInvoices).values({ id, partnerId: "P-1", invoiceDate: jst("2026-12-01"), status: "APPROVED", ...audit });
    }
    const body = v.parse(extractPreviewResponseSchema, await (await get("/?type=sales_invoices&from=2026-12-01&to=2026-12-01")).json());
    expect(body.totalCount).toBe(105);
    expect(body.rows).toHaveLength(EXTRACT_PREVIEW_LIMIT);
  });
});

describe("伝票データの抽出(プレビュー): 受注・発注・請求", () => {
  it("受注: 品目と状態で絞り、金額は明細の金額", async () => {
    await db.insert(schema.salesOrders).values([
      { id: "SO-1", partnerId: "P-1", orderDate: jst("2026-11-04"), status: "APPROVED", totalAmount: 500, ...audit },
      { id: "SO-2", partnerId: "P-1", orderDate: jst("2026-11-04"), status: "DRAFT", ...audit },
    ]);
    await db.insert(schema.salesOrderItems).values([
      { id: "SOI-1", salesOrderId: "SO-1", itemId: "ITEM-2", itemName: "品目B", quantity: 1, unitPrice: 500, amount: 500, sortOrder: 0 },
      { id: "SOI-2", salesOrderId: "SO-2", itemId: "ITEM-1", quantity: 1, unitPrice: 10, amount: 10, sortOrder: 0 },
    ]);
    const byItem = v.parse(extractPreviewResponseSchema, await (await get("/?type=sales_orders&itemId=ITEM-2")).json());
    expect(byItem.rows).toHaveLength(1);
    expect(byItem.rows[0]).toMatchObject({ documentId: "SO-1", amount: 500, partnerName: "得意先1" });

    const byStatus = v.parse(extractPreviewResponseSchema, await (await get("/?type=sales_orders&status=DRAFT")).json());
    expect(byStatus.rows.map((r) => r.documentId)).toEqual(["SO-2"]);
  });

  it("発注: 金額の列が無いため数量 × 単価で出し、仕入先で絞る", async () => {
    await db.insert(schema.orders).values([
      { id: "PO-1", partnerId: "P-3", orderDate: jst("2026-11-03"), status: "APPROVED", ...audit },
      { id: "PO-2", partnerId: "P-1", orderDate: jst("2026-11-03"), status: "APPROVED", ...audit },
    ]);
    await db.insert(schema.orderItems).values([
      { id: "POI-1", orderId: "PO-1", itemId: "ITEM-1", quantity: 3, unitPrice: 40, sortOrder: 0 },
      { id: "POI-2", orderId: "PO-2", itemId: "ITEM-1", quantity: 1, unitPrice: 10, sortOrder: 0 },
    ]);
    const body = v.parse(extractPreviewResponseSchema, await (await get("/?type=purchase_orders&partnerId=P-3")).json());
    expect(body.totalCount).toBe(1);
    expect(body.rows[0]).toMatchObject({ documentId: "PO-1", partnerName: "仕入先3", quantity: 3, unitPrice: 40, amount: 120 });
  });

  it("請求: 品目で絞ると、その品目の売上を含む請求の明細だけ残り、元の売上伝票番号を出す", async () => {
    await seedSalesInvoices();
    await db.insert(schema.billingHeaders).values([
      { id: "BL-1", partnerId: "P-1", billingDate: jst("2026-11-30"), mode: "PERIODIC", status: "APPROVED", totalAmount: 275, taxAmount: 25, ...audit },
      { id: "BL-2", partnerId: "P-1", billingDate: jst("2026-11-30"), mode: "PER_TRANSACTION", status: "DRAFT", totalAmount: 110, taxAmount: 10, ...audit },
    ]);
    await db.insert(schema.billingItems).values([
      { id: "BLI-1", billingHeaderId: "BL-1", salesInvoiceId: "SI-1", amount: 250, taxAmount: 25, sortOrder: 0, itemName: "売上1" },
      { id: "BLI-2", billingHeaderId: "BL-2", salesInvoiceId: "SI-3", amount: 100, taxAmount: 10, sortOrder: 0, itemName: "売上3" },
    ]);
    const body = v.parse(extractPreviewResponseSchema, await (await get("/?type=billing&itemId=ITEM-2")).json());
    expect(body.rows.map((r) => r.documentId)).toEqual(["BL-1"]);
    expect(body.rows[0]).toMatchObject({ salesInvoiceId: "SI-1", amount: 250, documentDate: "2026-11-30", status: "APPROVED" });
    expect(body.columns.map((c) => c.key)).toContain("salesInvoiceId");
  });
});

describe("伝票データの抽出: CSV", () => {
  beforeEach(seedSalesInvoices);

  it("CSV でも、実在しない日付と開始日が終了日より後の時は 400", async () => {
    expect((await get("/csv-download?type=sales_invoices&from=2026-02-30")).status).toBe(400);
    expect((await get("/csv-download?type=sales_invoices&from=2026-13-01")).status).toBe(400);
    expect((await get("/csv-download?type=sales_invoices&from=2026-11-10&to=2026-11-01")).status).toBe(400);
  });

  it("BOM 付きの CSV を、見出し付き・明細1行ごとで返し、ファイル名に種類と日付を入れる", async () => {
    const res = await get("/csv-download?type=sales_invoices&from=2026-11-01&to=2026-11-10", env);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="analytics_extract_sales_invoices_\d{4}-\d{2}-\d{2}\.csv"$/);
    // res.text() は先頭の BOM を外すため、バイト列で確かめる(UTF-8 の BOM は EF BB BF)
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    const lines = text.split("\n");
    expect(lines[0]).toBe(columnsOf("sales_invoices").map((c) => c.label).join(","));
    // 見出し + 4行(SI-1 の2明細・SI-2・SI-4)
    expect(lines).toHaveLength(5);
    expect(lines[1]).toContain('"SI-1","2026-11-05","P-1","得意先1","APPROVED"');
    expect(lines[4]).toContain('"SI-4"');
  });

  it("上限を超える時は 400(行は出さない)。上限ちょうどは出せる", async () => {
    const scope = { recordAudit: () => {} } as unknown as RequestScope;
    const filters = { type: "sales_invoices" as const, from: "2026-11-01", to: "2026-11-10" };
    await expect(new ExtractService(db, scope, 3).exportCsv(filters)).rejects.toThrow(extractTooManyRowsMessage(3));
    const csv = await new ExtractService(db, scope, 4).exportCsv(filters);
    expect(csv.split("\n")).toHaveLength(5);
  });

  it("既定の上限は 10,000 行で、文言に出す", () => {
    expect(EXTRACT_CSV_MAX_ROWS).toBe(10000);
    expect(extractTooManyRowsMessage()).toBe("件数が多すぎます。条件を絞ってください(上限 10,000 行)");
  });

  it("CSV を出すと、監査ログに記録する", async () => {
    await get("/csv-download?type=sales_invoices&from=2026-11-01&to=2026-11-10", env);
    const logs = await logDb.select().from(logSchema.auditLogs);
    const entry = logs.find((l) => l.action === "EXPORT_ANALYTICS_EXTRACT_CSV");
    expect(entry).toBeDefined();
    expect(entry?.tableName).toBe("analytics_extract");
    expect(entry?.recordId).toBe("sales_invoices");
    expect(JSON.parse(entry?.newValues ?? "{}")).toMatchObject({ recordCount: 4, from: "2026-11-01", to: "2026-11-10" });
  });
});

describe("伝票データの抽出: 権限", () => {
  it("ログインしていなければ 401", async () => {
    const ctx = createExecutionContext();
    const res = await analyticsExtractRouterBase.request("/?type=sales_invoices", {}, validatingEnv, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(401);
  });

  it("analytics_extract の read が無ければ 403(プレビュー・CSV とも)", async () => {
    const cookie = await seedUserWithScreenPermissions("user-noperm", ["analytics_sales:read"]);
    const headers = { Cookie: cookie };
    for (const path of ["/?type=sales_invoices", "/csv-download?type=sales_invoices"]) {
      const ctx = createExecutionContext();
      const res = await analyticsExtractRouterBase.request(path, { headers }, validatingEnv, ctx);
      await waitOnExecutionContext(ctx);
      expect(res.status).toBe(403);
    }
  });
});
