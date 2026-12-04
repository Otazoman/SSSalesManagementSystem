import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import * as journalSchema from "../../../db/journal-schema";
import { billingRouter as billingRouterBase } from "./index";
import { salesOrdersRouter as salesOrdersRouterBase } from "../orders/index";
import { refundsRouter as refundsRouterBase } from "../refunds/index";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { listUnpostedJournalSources, postJournalFromSource } from "../../../platform/journal/journal-sources";
import { assertSalesOrderAdvanceSettled } from "../../../platform/documents/advance-settlement";

// REQ-030 手順6・7: 前受の受注 → 前受請求 → 入金消込。消込が完了すると受注が前受済になり、
// 入金の仕訳は「現金預金 / 前受金」(組の区分 ADVANCE)。前受済になるまで出荷・売上を止める

const billingRouter = asUserWithScreenPermissions(billingRouterBase, SALES_SCREEN_RESOURCES);
const salesOrdersRouter = asUserWithScreenPermissions(salesOrdersRouterBase, SALES_SCREEN_RESOURCES);
const refundsRouter = asUserWithScreenPermissions(refundsRouterBase, SALES_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });
const journalDb = drizzle(env.DB_JOURNAL, { schema: journalSchema });
const now = new Date();

async function call(router: { request: typeof billingRouter.request }, path: string, method = "POST", body?: unknown) {
  const ctx = createExecutionContext();
  const res = await router.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function seedOrder(id: string, transactionType = "ADVANCE") {
  await db.insert(schema.salesOrders).values({
    id,
    title: "前受の案件",
    partnerId: "P-1",
    orderDate: now,
    status: "APPROVED",
    totalAmount: 11000,
    taxAmount: 1000,
    transactionType,
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
  await db.insert(schema.salesOrderItems).values({
    id: `${id}-1`,
    salesOrderId: id,
    itemName: "前受の品目",
    inputType: "DIRECT",
    quantity: 2,
    unitPrice: 5000,
    amount: 10000,
    sortOrder: 0,
  });
}

const findOrder = async (id: string) => (await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, id)))[0];

async function createAdvanceBilling(orderId = "SO-1") {
  const res = await call(salesOrdersRouter, `/${orderId}/advance-billing`);
  expect(res.status).toBe(200);
  const { id } = (await res.json()) as { id: string };
  // 入金を記録できるのは発行済みの請求(BUG-051)
  await db.update(schema.billingHeaders).set({ status: "ISSUED" }).where(eq(schema.billingHeaders.id, id));
  return id;
}

const receive = (billingId: string, body: Record<string, unknown>) => call(billingRouter, `/${billingId}/payment-receipts`, "POST", body);

async function seedAccount(code: string) {
  await db.insert(schema.accounts).values({ code, name: `科目${code}`, createdBy: "system", createdAt: now, updatedBy: "system", updatedAt: now });
}

beforeEach(async () => {
  await journalDb.delete(journalSchema.journalLines);
  await journalDb.delete(journalSchema.journalBatches);
  await db.delete(schema.journalPostingEvents);
  await db.delete(schema.journalPostingPatterns);
  await db.delete(schema.journalPostingRules);
  await db.delete(schema.refunds);
  await db.delete(schema.paymentReceipts);
  await db.delete(schema.cashReceipts);
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.accounts);
  await db.delete(schema.partnerContacts);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.delete("config");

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
    name: "得意先1",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

describe("REQ-030 手順6: 前受請求の作成", () => {
  it("取引区分が「通常」の受注からは作れない(400)", async () => {
    await seedOrder("SO-1", "NORMAL");
    const res = await call(salesOrdersRouter, "/SO-1/advance-billing");
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("取引区分が「前受」の受注だけ");
  });

  it("前受の受注から、明細を写した前受請求を作る。受注1件に1つだけ", async () => {
    await seedOrder("SO-1");
    const res = await call(salesOrdersRouter, "/SO-1/advance-billing");
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: string };
    const [header] = await db.select().from(schema.billingHeaders).where(eq(schema.billingHeaders.id, id));
    expect(header).toMatchObject({ billingType: "ADVANCE", salesOrderId: "SO-1", totalAmount: 11000, taxAmount: 1000, status: "DRAFT", partnerId: "P-1" });
    const items = await db.select().from(schema.billingItems).where(eq(schema.billingItems.billingHeaderId, id));
    expect(items).toMatchObject([{ itemName: "前受の品目", quantity: 2, unitPrice: 5000, amount: 10000, salesInvoiceId: null }]);

    const again = await call(salesOrdersRouter, "/SO-1/advance-billing");
    expect(again.status).toBe(400);
    expect(JSON.stringify(await again.json())).toContain("既に前受請求");
  });

  it("受注の承認が有効な時は、承認済みの受注からだけ作れる", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_sales_order_approval_enabled: true }));
    await seedOrder("SO-1");
    await db.update(schema.salesOrders).set({ status: "DRAFT" }).where(eq(schema.salesOrders.id, "SO-1"));
    expect((await call(salesOrdersRouter, "/SO-1/advance-billing")).status).toBe(400);
  });

  // BUG-043 / 19-33: 前受請求の請求日は、日本時間の今日の 0時(UTC)。UTC 16:00(= 日本時間 翌 01:00)でも日本時間の日付になる
  it("前受請求の請求日は、日本時間の今日(UTC 0時)で作られる", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-02T16:00:00Z"));
      await seedOrder("SO-1");
      const billingId = await createAdvanceBilling();
      const [header] = await db.select().from(schema.billingHeaders).where(eq(schema.billingHeaders.id, billingId));
      expect(header.billingDate).toEqual(new Date("2026-12-03T00:00:00Z"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("受注の詳細に前受請求の番号と消込の状況を出す", async () => {
    await seedOrder("SO-1");
    const billingId = await createAdvanceBilling();
    const res = await call(salesOrdersRouter, "/SO-1", "GET");
    expect(((await res.json()) as { advanceBilling: unknown }).advanceBilling).toMatchObject({
      id: billingId,
      totalAmount: 11000,
      reconciliationStatus: "UNRECONCILED",
    });
  });

  it("前受請求を作った後は、受注の金額・取引区分を変えられない(400)", async () => {
    await seedOrder("SO-1");
    await createAdvanceBilling();
    const form = new FormData();
    form.append(
      "orderData",
      JSON.stringify({
        partnerId: "P-1",
        orderDate: "2026-11-01",
        status: "APPROVED",
        items: [{ itemId: "", itemName: "前受の品目", inputType: "DIRECT", quantity: 3, unitPrice: 5000 }],
      }),
    );
    const ctx = createExecutionContext();
    const res = await salesOrdersRouter.request("/SO-1", { method: "PUT", body: form }, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("前受請求");
    expect((await findOrder("SO-1")).totalAmount).toBe(11000);
  });
});

describe("REQ-030 手順7: 前受請求の消込と前受済", () => {
  it("入金消込が完了すると受注を前受済にし(日付は入金日)、取り消すと外す", async () => {
    await seedOrder("SO-1");
    const billingId = await createAdvanceBilling();

    const partial = await receive(billingId, { receivedDate: "2026-11-10", amount: 5000 });
    expect(partial.status).toBe(200);
    expect((await findOrder("SO-1")).isPrepaid).toBe(false);

    expect((await receive(billingId, { receivedDate: "2026-11-20", amount: 6000 })).status).toBe(200);
    const settled = await findOrder("SO-1");
    expect(settled.isPrepaid).toBe(true);
    expect(settled.prepaidAt).toEqual(new Date("2026-11-20"));

    const [last] = await db.select().from(schema.paymentReceipts).where(eq(schema.paymentReceipts.amount, 6000));
    expect((await call(billingRouter, `/${billingId}/payment-receipts/${last.id}`, "DELETE")).status).toBe(200);
    expect(await findOrder("SO-1")).toMatchObject({ isPrepaid: false, prepaidAt: null });
  });

  it("差額(振込手数料)を含めて消込済みにしても前受済になる", async () => {
    await seedOrder("SO-1");
    const billingId = await createAdvanceBilling();
    const res = await receive(billingId, { receivedDate: "2026-11-20", amount: 10560, adjustment: { reason: "FEE", amount: 440 } });
    expect(res.status).toBe(200);
    expect((await findOrder("SO-1")).isPrepaid).toBe(true);
  });

  it("前受済になるまで、売上・出荷を止める(前受済になれば通す)", async () => {
    await seedOrder("SO-1");
    await expect(assertSalesOrderAdvanceSettled(env.DB, "SO-1", "売上を登録")).rejects.toThrow("まだ入金が済んでいない");
    const billingId = await createAdvanceBilling();
    await receive(billingId, { receivedDate: "2026-11-20", amount: 11000 });
    await expect(assertSalesOrderAdvanceSettled(env.DB, "SO-1", "売上を登録")).resolves.toBeUndefined();
  });

  it("通常の受注は止めない", async () => {
    await seedOrder("SO-1", "NORMAL");
    await expect(assertSalesOrderAdvanceSettled(env.DB, "SO-1", "出荷指示を作成")).resolves.toBeUndefined();
  });

  it("前受金を返金すると前受済を外す。元の受注で売上を作った後は、取消・返金ができない", async () => {
    await seedOrder("SO-1");
    const billingId = await createAdvanceBilling();
    await receive(billingId, { receivedDate: "2026-11-20", amount: 11000 });

    const refund = await call(refundsRouter, "/register", "POST", {
      sourceType: "BILLING",
      sourceId: billingId,
      refundDate: "2026-11-25",
      amount: 11000,
    });
    expect(refund.status).toBe(200);
    expect((await findOrder("SO-1")).isPrepaid).toBe(false);
    // 受け取った額より多くは返せない
    const over = await call(refundsRouter, "/register", "POST", { sourceType: "BILLING", sourceId: billingId, refundDate: "2026-11-25", amount: 1 });
    expect(over.status).toBe(400);

    // もう一度入金して前受済にし、売上を作った後は取消・返金ができない
    await receive(billingId, { receivedDate: "2026-11-26", amount: 11000 });
    expect((await findOrder("SO-1")).isPrepaid).toBe(true);
    await db.insert(schema.salesInvoices).values({
      id: "SI-1",
      partnerId: "P-1",
      salesOrderId: "SO-1",
      invoiceDate: now,
      status: "APPROVED",
      documentType: "SALE",
      totalAmount: 11000,
      taxAmount: 1000,
      billingStatus: "UNBILLED",
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
    const [latest] = await db.select().from(schema.paymentReceipts).where(eq(schema.paymentReceipts.receivedDate, new Date("2026-11-26")));
    const cancel = await call(billingRouter, `/${billingId}/payment-receipts/${latest.id}`, "DELETE");
    expect(cancel.status).toBe(400);
    expect(JSON.stringify(await cancel.json())).toContain("既に売上[SI-1]を作っている");
    const refundAfterSale = await call(refundsRouter, "/register", "POST", {
      sourceType: "BILLING",
      sourceId: billingId,
      refundDate: "2026-11-27",
      amount: 1000,
    });
    expect(refundAfterSale.status).toBe(400);
  });
});

describe("REQ-030 手順6: 前受請求の仕訳", () => {
  async function enableReceiptRule() {
    for (const code of ["1111", "1131", "2151"]) await seedAccount(code);
    await db.insert(schema.journalPostingRules).values({
      eventType: "RECEIPT",
      variableAccountPriority: "ITEM_MASTER_FIRST",
      cashAccountCode: "1111",
      receivableAccountCode: "1131",
      advanceReceivedAccountCode: "2151",
      enabled: true,
      updatedBy: "system",
      updatedAt: now,
    });
  }

  it("前受請求への入金は「現金預金 / 前受金」で仕訳にする。受注の「前受(受注)」の仕訳の候補には出さない", async () => {
    await enableReceiptRule();
    await seedOrder("SO-1");
    const billingId = await createAdvanceBilling();
    await receive(billingId, { receivedDate: "2026-11-20", amount: 11000 });

    const candidates = await listUnpostedJournalSources(env.DB, "payment_receipt", {});
    expect(candidates).toHaveLength(1);
    expect(candidates[0].documentType).toBe("ADVANCE");
    expect(await listUnpostedJournalSources(env.DB, "sales_order", {})).toHaveLength(0);

    const posted = await postJournalFromSource({
      db: env.DB,
      dbJournal: env.DB_JOURNAL,
      kind: "payment_receipt",
      sourceRefId: candidates[0].sourceRefId,
      performedById: "EMP001",
    });
    expect(posted.ok).toBe(true);
    const lines = await journalDb.select().from(journalSchema.journalLines);
    expect(lines.find((l) => l.side === "DEBIT")?.accountCode).toBe("1111");
    expect(lines.find((l) => l.side === "CREDIT")?.accountCode).toBe("2151");
  });

  it("前受請求の返金は組の区分 ADVANCE(前受金 / 現金預金)の候補になる", async () => {
    await seedOrder("SO-1");
    const billingId = await createAdvanceBilling();
    await receive(billingId, { receivedDate: "2026-11-20", amount: 11000 });
    await call(refundsRouter, "/register", "POST", { sourceType: "BILLING", sourceId: billingId, refundDate: "2026-11-25", amount: 3000 });
    const candidates = await listUnpostedJournalSources(env.DB, "refund_to_customer", {});
    expect(candidates.map((c) => c.documentType)).toEqual(["ADVANCE"]);
  });

  it("前受請求の差額は組の区分 ADVANCE_理由 の候補になる", async () => {
    await seedOrder("SO-1");
    const billingId = await createAdvanceBilling();
    await receive(billingId, { receivedDate: "2026-11-20", amount: 10560, adjustment: { reason: "FEE", amount: 440 } });
    const candidates = await listUnpostedJournalSources(env.DB, "payment_receipt_adjustment", {});
    expect(candidates.map((c) => c.documentType)).toEqual(["ADVANCE_FEE"]);
  });
});
