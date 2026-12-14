import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { Env } from "../../../types/env";
import { BillingRepository } from "./billing.repository";
import { BillingCsvService } from "./billing-csv.service";
import { BillingCrudService } from "./billing-crud.service";
import type { AppContext } from "../../../platform/http/app-context";
import { createTestRequestScope } from "../../../platform/http/request-scope.test-helper";

// BUG-156: 売上を指定して請求を CSV で取り込むと、その売上は請求済み(BILLED)になり、
// 取り込みの誤り(未承認・請求先違い・ほかの請求に入っている・前受済みの受注・重複)は1件も書き込まない

const db = drizzle(env.DB, { schema });
const now = new Date();
const HEADER = "id,title,partnerId,billingDate,mode,status,totalAmount,taxAmount,memo,salesInvoiceId,itemAmount,itemTaxAmount";
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

async function withContext<T>(fn: (c: AppContext) => Promise<T>): Promise<T> {
  const app = new Hono<{ Bindings: Env }>();
  let result!: T;
  app.get("/run", async (c) => {
    result = await fn(c);
    return c.json({});
  });
  const ctx = createExecutionContext();
  await app.request("/run", {}, env, ctx);
  await waitOnExecutionContext(ctx);
  return result;
}

// 1行の請求データ(明細1行・売上を指定)
const row = (billingId: string, partnerId: string, salesInvoiceId: string) =>
  `${billingId},請求,${partnerId},2026-10-01,PER_TRANSACTION,DRAFT,11000,1000,,${salesInvoiceId},11000,1000`;

// 取込を実行し、成功した結果または投げられた例外を返す(withContext は例外を外へ出さないため、ここで受ける)
async function runImport(rows: string[]) {
  return withContext(async (c) => {
    const service = new BillingCsvService(new BillingRepository(c.env.DB), createTestRequestScope(c.env));
    try {
      const result = await service.bulkImportCsv(new File([[HEADER, ...rows].join("\n")], "billing.csv", { type: "text/csv" }));
      return { result, error: null as Error | null };
    } catch (e) {
      return { result: null, error: e as Error };
    }
  });
}

async function importErrorMessage(rows: string[]): Promise<string> {
  const { error } = await runImport(rows);
  expect(error).toBeInstanceOf(Error);
  return (error as Error).message;
}

async function seedInvoice(id: string, overrides: Partial<typeof schema.salesInvoices.$inferInsert> = {}) {
  await db.insert(schema.salesInvoices).values({
    id,
    partnerId: "P-1",
    invoiceDate: now,
    status: "APPROVED",
    documentType: "SALE",
    totalAmount: 11000,
    taxAmount: 1000,
    billingStatus: "UNBILLED",
    ...audit,
    ...overrides,
  });
}

async function seedBilling(id: string, status = "DRAFT") {
  await db.insert(schema.billingHeaders).values({
    id,
    partnerId: "P-1",
    title: `請求${id}`,
    billingDate: now,
    mode: "PER_TRANSACTION",
    status,
    totalAmount: 11000,
    taxAmount: 1000,
    ...audit,
  });
}

async function seedItem(id: string, billingHeaderId: string, salesInvoiceId: string) {
  await db.insert(schema.billingItems).values({
    id,
    billingHeaderId,
    salesInvoiceId,
    amount: 10000,
    taxAmount: 1000,
    sortOrder: 0,
  });
}

async function billingStatusOf(id: string) {
  const [inv] = await db.select().from(schema.salesInvoices).where(eq(schema.salesInvoices.id, id));
  return inv.billingStatus;
}

async function headerExists(id: string) {
  return (await db.select().from(schema.billingHeaders).where(eq(schema.billingHeaders.id, id))).length > 0;
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrders);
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
  await db.insert(schema.partners).values([
    { id: "P-1", name: "取引先1", ...audit },
    { id: "P-2", name: "取引先2", ...audit },
  ]);
});

describe("BUG-156: 売上を指定した請求のCSV取込で、売上を請求済みにする", () => {
  it("取り込んだ売上は請求済み(BILLED)になり、画面の請求作成では選べない", async () => {
    await seedInvoice("SI-1");

    const { error } = await runImport([row("BL-NEW", "P-1", "SI-1")]);
    expect(error).toBeNull();
    expect(await billingStatusOf("SI-1")).toBe("BILLED");

    const createError = await withContext(async (c) => {
      const service = new BillingCrudService(new BillingRepository(c.env.DB), createTestRequestScope(c.env));
      try {
        await service.createBilling({
          partnerId: "P-1",
          mode: "PER_TRANSACTION",
          billingDate: now.toISOString(),
          periodStart: null,
          periodEnd: null,
          title: null,
          memo: null,
          salesInvoiceIds: ["SI-1"],
        });
        return null;
      } catch (e) {
        return e as Error;
      }
    });
    expect(createError).toBeInstanceOf(Error);
    expect(createError?.message).toContain("既に請求済み");
  });

  it("1: 存在しない売上は、行番号つきで報告し、何も書き込まない", async () => {
    const message = await importErrorMessage([row("BL-E1", "P-1", "SI-NOPE")]);

    expect(message).toBe("2行目: 売上[SI-NOPE]が見つかりません");
    expect(await headerExists("BL-E1")).toBe(false);
  });

  it("2: 承認済みでない売上は、行番号つきで報告し、何も書き込まない", async () => {
    await seedInvoice("SI-DRAFT", { status: "DRAFT" });

    const message = await importErrorMessage([row("BL-E2", "P-1", "SI-DRAFT")]);

    expect(message).toBe("2行目: 売上[SI-DRAFT]は承認済みではないため請求対象にできません");
    expect(await headerExists("BL-E2")).toBe(false);
    expect(await billingStatusOf("SI-DRAFT")).toBe("UNBILLED");
  });

  it("3: 売上の取引先が請求の取引先と違うと、行番号つきで報告し、何も書き込まない", async () => {
    await seedInvoice("SI-P2", { partnerId: "P-2" });

    const message = await importErrorMessage([row("BL-E3", "P-1", "SI-P2")]);

    expect(message).toBe("2行目: 売上[SI-P2]の取引先が指定の請求先と一致しません");
    expect(await headerExists("BL-E3")).toBe(false);
  });

  it("4: 同じ売上が複数行にあると(別の請求でも)、重複として報告し、何も書き込まない", async () => {
    await seedInvoice("SI-1");

    const message = await importErrorMessage([row("BL-E4A", "P-1", "SI-1"), row("BL-E4B", "P-1", "SI-1")]);

    expect(message).toBe("3行目: 売上[SI-1]は2行目と重複して指定されています(同じ売上は1回だけ指定してください)");
    expect(await headerExists("BL-E4A")).toBe(false);
    expect(await headerExists("BL-E4B")).toBe(false);
    expect(await billingStatusOf("SI-1")).toBe("UNBILLED");
  });

  it.each(["BILLED", "UNBILLED"] as const)(
    "5: ほかの請求に入っている売上は、行番号つきで請求の番号を示して報告し、何も書き込まない(売上の状態が %s のとき)",
    async (billingStatus) => {
      await seedInvoice("SI-1", { billingStatus });
      await seedBilling("BL-OTHER");
      await seedItem("ITEM-OTHER", "BL-OTHER", "SI-1");

      const message = await importErrorMessage([row("BL-E5", "P-1", "SI-1")]);

      expect(message).toBe("2行目: 売上[SI-1]は既に請求[BL-OTHER]に含まれているため、請求の対象にできません");
      expect(await headerExists("BL-E5")).toBe(false);
      expect(await billingStatusOf("SI-1")).toBe(billingStatus);
    },
  );

  it("6: 前受済みの受注の売上(SALE)は、行番号つきで報告し、何も書き込まない。同じ請求に既に入っている売上は上書きとして取り込める", async () => {
    await db.insert(schema.salesOrders).values({ id: "SO-PRE", partnerId: "P-1", orderDate: now, isPrepaid: true, totalAmount: 11000, ...audit });
    await seedInvoice("SI-PRE", { salesOrderId: "SO-PRE" });

    const message = await importErrorMessage([row("BL-E6", "P-1", "SI-PRE")]);
    expect(message).toBe("2行目: 売上[SI-PRE]は前受済みの受注[SO-PRE]の売上のため、請求の対象にできません(前受金で充当済みです)");
    expect(await headerExists("BL-E6")).toBe(false);

    // 同じ請求に既に入っている売上は、前受でも上書きとして取り込める(既存の請求を作り直すため)
    await seedBilling("BL-PRE");
    await seedItem("ITEM-PRE", "BL-PRE", "SI-PRE");
    const { error } = await runImport([row("BL-PRE", "P-1", "SI-PRE")]);
    expect(error).toBeNull();
  });

  it("複数の誤りは、行番号つきで全て報告し、正しい行も含めて何も書き込まない", async () => {
    await seedInvoice("SI-DRAFT", { status: "DRAFT" });
    await seedInvoice("SI-P2", { partnerId: "P-2" });
    await seedInvoice("SI-OK");

    const message = await importErrorMessage([
      row("BL-M", "P-1", "SI-NOPE"),
      row("BL-M", "P-1", "SI-DRAFT"),
      row("BL-M", "P-1", "SI-P2"),
      row("BL-M", "P-1", "SI-OK"),
    ]);

    expect(message.split("\n")).toEqual([
      "2行目: 売上[SI-NOPE]が見つかりません",
      "3行目: 売上[SI-DRAFT]は承認済みではないため請求対象にできません",
      "4行目: 売上[SI-P2]の取引先が指定の請求先と一致しません",
    ]);
    expect(await headerExists("BL-M")).toBe(false);
    expect(await billingStatusOf("SI-OK")).toBe("UNBILLED");
  });

  it("同じファイルを再度取り込んでも成功し、売上は請求済みのまま", async () => {
    await seedInvoice("SI-1");
    const rows = [row("BL-RE", "P-1", "SI-1")];

    expect((await runImport(rows)).error).toBeNull();
    expect((await runImport(rows)).error).toBeNull();

    expect(await billingStatusOf("SI-1")).toBe("BILLED");
    const items = await db.select().from(schema.billingItems).where(eq(schema.billingItems.billingHeaderId, "BL-RE"));
    expect(items).toHaveLength(1);
  });

  it("請求を上書きして、その請求から外れた売上は未請求に戻る", async () => {
    await seedInvoice("SI-1", { billingStatus: "BILLED" });
    await seedInvoice("SI-2", { billingStatus: "BILLED" });
    await seedBilling("BL-OW");
    await seedItem("ITEM-OW-1", "BL-OW", "SI-1");
    await seedItem("ITEM-OW-2", "BL-OW", "SI-2");

    const { error } = await runImport([row("BL-OW", "P-1", "SI-1")]);

    expect(error).toBeNull();
    expect(await billingStatusOf("SI-1")).toBe("BILLED");
    expect(await billingStatusOf("SI-2")).toBe("UNBILLED");
  });

  it("未請求のままの売上が、取り込む請求に既に入っていれば、請求済みになる", async () => {
    await seedInvoice("SI-2", { billingStatus: "UNBILLED" });
    await seedBilling("BL-UL");
    await seedItem("ITEM-UL", "BL-UL", "SI-2");

    const { error } = await runImport([row("BL-UL", "P-1", "SI-2")]);

    expect(error).toBeNull();
    expect(await billingStatusOf("SI-2")).toBe("BILLED");
  });

  it("承認機能が有効な間も、取り込んだ売上は請求済みになる(請求は下書き)", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_billing_approval_enabled: true }));
    await seedInvoice("SI-1");

    const { error } = await runImport([row("BL-AP", "P-1", "SI-1")]);

    expect(error).toBeNull();
    const [header] = await db.select().from(schema.billingHeaders).where(eq(schema.billingHeaders.id, "BL-AP"));
    expect(header.status).toBe("DRAFT");
    expect(await billingStatusOf("SI-1")).toBe("BILLED");
  });

  it("売上が100件を超える取込でも、全て請求済みになる", async () => {
    const count = 120;
    const ids = Array.from({ length: count }, (_, i) => `SI-M${String(i + 1).padStart(3, "0")}`);
    for (const id of ids) await seedInvoice(id);

    const { error } = await runImport(ids.map((id) => row("BL-MANY", "P-1", id)));

    expect(error).toBeNull();
    const rows = await db.select().from(schema.salesInvoices);
    expect(rows.filter((r) => ids.includes(r.id)).every((r) => r.billingStatus === "BILLED")).toBe(true);
    const items = await db.select().from(schema.billingItems).where(eq(schema.billingItems.billingHeaderId, "BL-MANY"));
    expect(items).toHaveLength(count);
  });

  it("書き込みに失敗したら、確保した売上は未請求に戻る", async () => {
    await seedInvoice("SI-1");
    await seedInvoice("SI-2");

    const error = await withContext(async (c) => {
      // 書き込みの batch だけを失敗させる(売上の確保は本物の DB に対して行われる)
      const scope = createTestRequestScope(c.env);
      const failingDb = new Proxy(scope.db, {
        get(target, prop) {
          if (prop === "batch") return async () => { throw new Error("書き込みに失敗(テスト)"); };
          return Reflect.get(target, prop, target);
        },
      });
      const failingScope = new Proxy(scope, {
        get(target, prop) {
          if (prop === "db") return failingDb;
          return Reflect.get(target, prop, target);
        },
      });
      const service = new BillingCsvService(new BillingRepository(c.env.DB), failingScope);
      try {
        await service.bulkImportCsv(
          new File([[HEADER, row("BL-CF", "P-1", "SI-1"), row("BL-CF", "P-1", "SI-2")].join("\n")], "billing.csv", { type: "text/csv" }),
        );
        return null;
      } catch (e) {
        return e as Error;
      }
    });

    expect(error?.message).toBe("書き込みに失敗(テスト)");
    expect(await billingStatusOf("SI-1")).toBe("UNBILLED");
    expect(await billingStatusOf("SI-2")).toBe("UNBILLED");
    expect(await headerExists("BL-CF")).toBe(false);
  });
});
