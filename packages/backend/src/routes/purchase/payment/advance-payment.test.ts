import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import * as journalSchema from "../../../db/journal-schema";
import { paymentRouter as paymentRouterBase } from "./index";
import { purchaseOrdersRouter as purchaseOrdersRouterBase } from "../orders/index";
import { purchaseRefundsRouter as purchaseRefundsRouterBase } from "../refunds/index";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { listUnpostedJournalSources, postJournalFromSource } from "../../../platform/journal/journal-sources";
import { assertPurchaseOrderAdvanceSettled, purchaseOrderAdvanceWarning } from "../../../platform/documents/advance-settlement";

// REQ-030 手順6・7: 前払の発注 → 前払の支払 → 支払消込。消込が完了すると発注が前払済になり、
// 支払の仕訳は「前渡金 / 現金預金」(組の区分 ADVANCE)。前払済になるまで仕入を止め、入荷は知らせるだけ

const paymentRouter = asUserWithScreenPermissions(paymentRouterBase, PURCHASE_SCREEN_RESOURCES);
const purchaseOrdersRouter = asUserWithScreenPermissions(purchaseOrdersRouterBase, PURCHASE_SCREEN_RESOURCES);
const purchaseRefundsRouter = asUserWithScreenPermissions(purchaseRefundsRouterBase, PURCHASE_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });
const journalDb = drizzle(env.DB_JOURNAL, { schema: journalSchema });
const now = new Date();

async function call(router: { request: typeof paymentRouter.request }, path: string, method = "POST", body?: unknown) {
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
  await db.insert(schema.orders).values({
    id,
    title: "前払の案件",
    partnerId: "SUP-1",
    orderDate: now,
    status: "APPROVED",
    totalAmount: 22000,
    taxAmount: 2000,
    transactionType,
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
}

const findOrder = async (id: string) => (await db.select().from(schema.orders).where(eq(schema.orders.id, id)))[0];

async function createAdvancePayment(orderId = "PO-1") {
  const res = await call(purchaseOrdersRouter, `/${orderId}/advance-payment`);
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: string }).id;
}

const disburse = (paymentId: string, body: Record<string, unknown>) =>
  call(paymentRouter, `/${paymentId}/disbursements`, "POST", { method: "BANK_TRANSFER", ...body });

beforeEach(async () => {
  await journalDb.delete(journalSchema.journalLines);
  await journalDb.delete(journalSchema.journalBatches);
  await db.delete(schema.journalPostingEvents);
  await db.delete(schema.journalPostingPatterns);
  await db.delete(schema.journalPostingRules);
  await db.delete(schema.refunds);
  await db.delete(schema.paymentDisbursements);
  await db.delete(schema.cashDisbursements);
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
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
    id: "SUP-1",
    name: "仕入先1",
    type: "SUPPLIER",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

describe("REQ-030 手順6: 前払の支払の作成", () => {
  it("取引区分が「通常」の発注からは作れない(400)", async () => {
    await seedOrder("PO-1", "NORMAL");
    const res = await call(purchaseOrdersRouter, "/PO-1/advance-payment");
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("取引区分が「前払」の発注だけ");
  });

  it("前払の発注から、発注の全額の前払の支払を作る。発注1件に1つだけ。発注の詳細に出す", async () => {
    await seedOrder("PO-1");
    const id = await createAdvancePayment();
    const [header] = await db.select().from(schema.paymentHeaders).where(eq(schema.paymentHeaders.id, id));
    expect(header).toMatchObject({ paymentType: "ADVANCE", orderId: "PO-1", totalAmount: 22000, taxAmount: 2000, status: "DRAFT" });
    const items = await db.select().from(schema.paymentHeaderItems).where(eq(schema.paymentHeaderItems.paymentHeaderId, id));
    expect(items).toMatchObject([{ amount: 22000, taxAmount: 2000, purchaseRecognitionId: null }]);

    expect((await call(purchaseOrdersRouter, "/PO-1/advance-payment")).status).toBe(400);
    const detail = await call(purchaseOrdersRouter, "/PO-1", "GET");
    expect(((await detail.json()) as { advancePayment: unknown }).advancePayment).toMatchObject({ id, reconciliationStatus: "UNRECONCILED" });
  });
});

describe("REQ-030 手順7: 前払の支払の消込と前払済", () => {
  it("支払消込が完了すると発注を前払済にし(日付は支払日)、取り消すと外す", async () => {
    await seedOrder("PO-1");
    const paymentId = await createAdvancePayment();
    expect((await disburse(paymentId, { paidDate: "2026-11-10", amount: 10000 })).status).toBe(200);
    expect((await findOrder("PO-1")).isPaid).toBe(false);
    expect((await disburse(paymentId, { paidDate: "2026-11-20", amount: 12000 })).status).toBe(200);
    const settled = await findOrder("PO-1");
    expect(settled.isPaid).toBe(true);
    expect(settled.paidAt).toEqual(new Date("2026-11-20"));

    const [last] = await db.select().from(schema.paymentDisbursements).where(eq(schema.paymentDisbursements.amount, 12000));
    expect((await call(paymentRouter, `/${paymentId}/disbursements/${last.id}`, "DELETE")).status).toBe(200);
    expect(await findOrder("PO-1")).toMatchObject({ isPaid: false, paidAt: null });
  });

  it("前払済になるまで仕入を止め、入荷は知らせるだけ", async () => {
    await seedOrder("PO-1");
    await expect(assertPurchaseOrderAdvanceSettled(env.DB, "PO-1", "仕入を登録")).rejects.toThrow("まだ支払が済んでいない");
    expect(await purchaseOrderAdvanceWarning(env.DB, "PO-1")).toContain("まだ支払が済んでいません");
    const paymentId = await createAdvancePayment();
    await disburse(paymentId, { paidDate: "2026-11-20", amount: 22000 });
    await expect(assertPurchaseOrderAdvanceSettled(env.DB, "PO-1", "仕入を登録")).resolves.toBeUndefined();
    expect(await purchaseOrderAdvanceWarning(env.DB, "PO-1")).toBeNull();
  });

  it("前渡金の返金を登録すると前払済を外す。元の発注で仕入を作った後は、取消・返金ができない", async () => {
    await seedOrder("PO-1");
    const paymentId = await createAdvancePayment();
    await disburse(paymentId, { paidDate: "2026-11-20", amount: 22000 });
    const refund = await call(purchaseRefundsRouter, "/register", "POST", {
      sourceType: "PAYMENT",
      sourceId: paymentId,
      refundDate: "2026-11-25",
      amount: 22000,
    });
    expect(refund.status).toBe(200);
    expect((await findOrder("PO-1")).isPaid).toBe(false);

    await disburse(paymentId, { paidDate: "2026-11-26", amount: 22000 });
    expect((await findOrder("PO-1")).isPaid).toBe(true);
    await db.insert(schema.purchaseRecognitions).values({
      id: "PR-1",
      partnerId: "SUP-1",
      orderId: "PO-1",
      recognitionDate: now,
      status: "APPROVED",
      documentType: "PURCHASE",
      totalAmount: 22000,
      taxAmount: 2000,
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
    const [latest] = await db.select().from(schema.paymentDisbursements).where(eq(schema.paymentDisbursements.paidDate, new Date("2026-11-26")));
    const cancel = await call(paymentRouter, `/${paymentId}/disbursements/${latest.id}`, "DELETE");
    expect(cancel.status).toBe(400);
    expect(JSON.stringify(await cancel.json())).toContain("既に仕入[PR-1]を作っている");
  });
});

describe("REQ-030 手順6: 前払の支払の仕訳", () => {
  it("前払の支払の支払消込は「前渡金 / 現金預金」で仕訳にする。発注の「前払(発注)」の候補には出さない", async () => {
    for (const code of ["1111", "1151", "2101"]) {
      await db.insert(schema.accounts).values({ code, name: `科目${code}`, createdBy: "system", createdAt: now, updatedBy: "system", updatedAt: now });
    }
    await db.insert(schema.journalPostingRules).values({
      eventType: "DISBURSEMENT",
      variableAccountPriority: "ITEM_MASTER_FIRST",
      cashAccountCode: "1111",
      payableAccountCode: "2101",
      prepaidAccountCode: "1151",
      enabled: true,
      updatedBy: "system",
      updatedAt: now,
    });
    await seedOrder("PO-1");
    const paymentId = await createAdvancePayment();
    await disburse(paymentId, { paidDate: "2026-11-20", amount: 22000 });

    const candidates = await listUnpostedJournalSources(env.DB, "payment_disbursement", {});
    expect(candidates.map((c) => c.documentType)).toEqual(["ADVANCE"]);
    expect(await listUnpostedJournalSources(env.DB, "purchase_order", {})).toHaveLength(0);
    const posted = await postJournalFromSource({
      db: env.DB,
      dbJournal: env.DB_JOURNAL,
      kind: "payment_disbursement",
      sourceRefId: candidates[0].sourceRefId,
      performedById: "EMP001",
    });
    expect(posted.ok).toBe(true);
    const lines = await journalDb.select().from(journalSchema.journalLines);
    expect(lines.find((l) => l.side === "DEBIT")?.accountCode).toBe("1151");
    expect(lines.find((l) => l.side === "CREDIT")?.accountCode).toBe("1111");
  });
});
