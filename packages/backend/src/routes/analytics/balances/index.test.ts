import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import * as v from "valibot";
import { analyticsBalancesRouter as analyticsBalancesRouterBase } from "./index";
import { balancesResponseSchema, type BalancesResponse } from "shared/analytics/balances";
import { asUserWithScreenPermissions, seedUserWithScreenPermissions } from "../../../../test/support/screen-permission";

const analyticsBalancesRouter = asUserWithScreenPermissions(analyticsBalancesRouterBase, ["analytics_balances"]);
// 応答の形を、shared の定義(valibot)で検査する(ENABLE_RESPONSE_VALIDATION="true" は応答の検査も働かせる)
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-11-01T00:00:00Z");
const AS_OF = "2026-12-04";

// 日本時間の日付(YYYY-MM-DD)の、基準日から n 日前
function daysBefore(asOf: string, n: number): string {
  const [y, m, d] = asOf.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
}
// 日本時間の日付の 0 時(timestamp の保存値)
function jst(ymd: string): Date {
  return new Date(`${ymd}T00:00:00+09:00`);
}
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };

beforeEach(async () => {
  await db.delete(schema.cashReceiptAdvanceApplications);
  await db.delete(schema.refunds);
  await db.delete(schema.paymentReceipts);
  await db.delete(schema.cashReceipts);
  await db.delete(schema.cashDisbursements);
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.partners);
  await db.delete(schema.userRoles);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "emp001@example.com",
    name: "テスト",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values([
    { id: "P-1", name: "得意先A", ...audit },
    { id: "P-2", name: "得意先B", ...audit },
    { id: "S-1", name: "仕入先A", ...audit },
  ]);
});

async function seedBilling(
  id: string,
  opts: {
    partnerId?: string;
    billingDate: string;
    total: number;
    reconciled?: number;
    billingType?: string;
    status?: string;
  },
) {
  await db.insert(schema.billingHeaders).values({
    id,
    partnerId: opts.partnerId ?? "P-1",
    title: id,
    billingDate: jst(opts.billingDate),
    mode: "PER_TRANSACTION",
    status: opts.status ?? "ISSUED",
    totalAmount: opts.total,
    taxAmount: 0,
    reconciledAmount: opts.reconciled ?? 0,
    reconciliationStatus: "UNRECONCILED",
    billingType: opts.billingType ?? "NORMAL",
    ...audit,
  });
}

async function seedInvoice(
  id: string,
  opts: { invoiceDate: string; total: number; documentType?: string; status?: string; billingStatus?: string; partnerId?: string },
) {
  await db.insert(schema.salesInvoices).values({
    id,
    partnerId: opts.partnerId ?? "P-1",
    invoiceDate: jst(opts.invoiceDate),
    status: opts.status ?? "APPROVED",
    documentType: opts.documentType ?? "SALE",
    totalAmount: opts.total,
    taxAmount: 0,
    billingStatus: opts.billingStatus ?? "UNBILLED",
    ...audit,
  });
}

async function seedCashReceipt(
  id: string,
  opts: { receiptDate: string; amount: number; status?: string; approvalStatus?: string; partnerId?: string },
) {
  await db.insert(schema.cashReceipts).values({
    id,
    partnerId: opts.partnerId ?? "P-1",
    receiptDate: jst(opts.receiptDate),
    amount: opts.amount,
    method: "BANK_TRANSFER",
    status: opts.status ?? "UNLINKED",
    approvalStatus: opts.approvalStatus ?? "APPROVED",
    ...audit,
  });
}

async function seedPurchase(
  id: string,
  opts: { recognitionDate: string; total: number; documentType?: string; status?: string; paymentStatus?: string; partnerId?: string },
) {
  await db.insert(schema.purchaseRecognitions).values({
    id,
    partnerId: opts.partnerId ?? "S-1",
    recognitionDate: jst(opts.recognitionDate),
    status: opts.status ?? "APPROVED",
    documentType: opts.documentType ?? "PURCHASE",
    totalAmount: opts.total,
    taxAmount: 0,
    paymentStatus: opts.paymentStatus ?? "UNPAID",
    ...audit,
  });
}

async function seedDisbursement(
  id: string,
  opts: { disbursementDate: string; amount: number; status?: string; approvalStatus?: string },
) {
  await db.insert(schema.cashDisbursements).values({
    id,
    partnerId: "S-1",
    disbursementDate: jst(opts.disbursementDate),
    amount: opts.amount,
    method: "BANK_TRANSFER",
    status: opts.status ?? "UNLINKED",
    approvalStatus: opts.approvalStatus ?? "APPROVED",
    ...audit,
  });
}

async function get(query: string, e: unknown = env): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await analyticsBalancesRouter.request(`/${query}`, {}, e, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function getJson(query: string): Promise<BalancesResponse> {
  const res = await get(query);
  expect(res.status).toBe(200);
  return (await res.json()) as BalancesResponse;
}

function receivableRow(body: BalancesResponse, partnerId: string) {
  if (body.kind !== "receivable") throw new Error("receivable expected");
  const row = body.rows.find((r) => r.partnerId === partnerId);
  if (!row) throw new Error(`row ${partnerId} not found`);
  return row;
}

function payableRow(body: BalancesResponse, partnerId: string) {
  if (body.kind !== "payable") throw new Error("payable expected");
  const row = body.rows.find((r) => r.partnerId === partnerId);
  if (!row) throw new Error(`row ${partnerId} not found`);
  return row;
}

describe("GET /api/analytics/balances: 売掛(receivable)", () => {
  it("請求の残 = 合計 − 消込済み。残りを請求日からの経過日数の区分に入れる(部分消込)", async () => {
    await seedBilling("BL-1", { billingDate: daysBefore(AS_OF, 10), total: 10000, reconciled: 4000 });
    const body = await getJson(`?asOf=${AS_OF}&kind=receivable`);
    const row = receivableRow(body, "P-1");
    expect(row.aging0To30).toBe(6000);
    expect(row.billingBalance).toBe(6000);
    expect(body.totals.billingBalance).toBe(6000);
  });

  it("全額消込済みの請求は残高に含めない(行も出ない)", async () => {
    await seedBilling("BL-PAID", { billingDate: daysBefore(AS_OF, 10), total: 10000, reconciled: 10000 });
    const body = await getJson(`?asOf=${AS_OF}&kind=receivable`);
    expect(body.rows.find((r) => r.partnerId === "P-1")).toBeUndefined();
    expect(body.totals.billingBalance).toBe(0);
  });

  it("承認申請中の入金(PENDING)は、残高から差し引く(承認済みの入金は消込済みの側で差し引き済み)", async () => {
    await seedBilling("BL-P", { billingDate: daysBefore(AS_OF, 5), total: 10000 });
    await db.insert(schema.paymentReceipts).values({
      id: "PR-PENDING",
      billingHeaderId: "BL-P",
      receivedDate: jst(AS_OF),
      amount: 2000,
      adjustmentAmount: 0,
      method: "BANK_TRANSFER",
      reconciledById: "user-001",
      reconciledAt: now,
      approvalStatus: "PENDING",
    });
    await db.insert(schema.paymentReceipts).values({
      id: "PR-REMANDED",
      billingHeaderId: "BL-P",
      receivedDate: jst(AS_OF),
      amount: 3000,
      adjustmentAmount: 0,
      method: "BANK_TRANSFER",
      reconciledById: "user-001",
      reconciledAt: now,
      approvalStatus: "REMANDED",
    });
    const row = receivableRow(await getJson(`?asOf=${AS_OF}`), "P-1");
    // 差戻しの入金は数えない。申請中の 2000 だけを差し引く
    expect(row.billingBalance).toBe(8000);
  });

  it("基準日より後の請求日の請求は含めない(asOf で切る)", async () => {
    await seedBilling("BL-FUTURE", { billingDate: "2026-12-10", total: 5000 });
    await seedBilling("BL-PAST", { billingDate: "2026-11-20", total: 3000 });
    const body = await getJson("?asOf=2026-12-04");
    expect(receivableRow(body, "P-1").billingBalance).toBe(3000);

    // 基準日を過去にすると、その時点の残高になる(2026-11-20 の請求は 11-25 時点では残り、11-15 時点では無い)
    const mid = await getJson("?asOf=2026-11-25");
    expect(receivableRow(mid, "P-1").billingBalance).toBe(3000);
    const earlier = await getJson("?asOf=2026-11-15");
    expect(earlier.rows.find((r) => r.partnerId === "P-1")).toBeUndefined();
  });

  it("経過日数の区分の境界: 30/31日、60/61日、90/91日", async () => {
    await seedBilling("B30", { billingDate: daysBefore(AS_OF, 30), total: 1 });
    await seedBilling("B31", { billingDate: daysBefore(AS_OF, 31), total: 10 });
    await seedBilling("B60", { billingDate: daysBefore(AS_OF, 60), total: 100 });
    await seedBilling("B61", { billingDate: daysBefore(AS_OF, 61), total: 1000 });
    await seedBilling("B90", { billingDate: daysBefore(AS_OF, 90), total: 10000 });
    await seedBilling("B91", { billingDate: daysBefore(AS_OF, 91), total: 100000 });
    const body = await getJson(`?asOf=${AS_OF}`);
    const row = receivableRow(body, "P-1");
    expect(row.aging0To30).toBe(1);
    expect(row.aging31To60).toBe(10 + 100);
    expect(row.aging61To90).toBe(1000 + 10000);
    expect(row.aging91Plus).toBe(100000);
    expect(row.billingBalance).toBe(111111);
    expect(body.totals.aging91Plus).toBe(100000);
  });

  it("前受請求(ADVANCE)は通常の売掛として区分に入れ、うち前受請求の列にも出す", async () => {
    await seedBilling("BL-ADV", { billingDate: daysBefore(AS_OF, 40), total: 5000, billingType: "ADVANCE" });
    await seedBilling("BL-NORMAL", { billingDate: daysBefore(AS_OF, 40), total: 2000 });
    const row = receivableRow(await getJson(`?asOf=${AS_OF}`), "P-1");
    expect(row.aging31To60).toBe(7000);
    expect(row.billingBalance).toBe(7000);
    expect(row.advanceBillingBalance).toBe(5000);
  });

  it("未請求の売上: 承認済み・未請求の売上を税込で数え、返品・値引・訂正は差し引く。請求済み・下書き・基準日後は含めない", async () => {
    await seedInvoice("SI-SALE", { invoiceDate: "2026-11-30", total: 11000 });
    await seedInvoice("SI-RETURN", { invoiceDate: "2026-11-30", total: 3000, documentType: "RETURN" });
    await seedInvoice("SI-DISC", { invoiceDate: "2026-11-30", total: 500, documentType: "DISCOUNT" });
    await seedInvoice("SI-BILLED", { invoiceDate: "2026-11-30", total: 99999, billingStatus: "BILLED" });
    await seedInvoice("SI-DRAFT", { invoiceDate: "2026-11-30", total: 99999, status: "DRAFT" });
    await seedInvoice("SI-FUTURE", { invoiceDate: "2026-12-10", total: 99999 });
    const body = await getJson(`?asOf=${AS_OF}`);
    expect(receivableRow(body, "P-1").unbilledSales).toBe(11000 - 3000 - 500);
    expect(body.totals.unbilledSales).toBe(7500);
  });

  it("仮受(未紐づけの入金): 未紐づけ・承認済みの単体入金から、充当額と返金を差し引く。紐づけ済み・承認申請中は含めない", async () => {
    await seedInvoice("SI-APPLY", { invoiceDate: "2026-11-30", total: 2000, billingStatus: "BILLED" });
    await seedCashReceipt("CR-1", { receiptDate: "2026-11-15", amount: 5000 });
    await db.insert(schema.cashReceiptAdvanceApplications).values({
      id: "APP-1",
      cashReceiptId: "CR-1",
      salesInvoiceId: "SI-APPLY",
      amount: 2000,
      appliedById: "user-001",
      appliedAt: jst("2026-11-20"),
    });
    await db.insert(schema.refunds).values({
      id: "RF-1",
      direction: "TO_CUSTOMER",
      partnerId: "P-1",
      refundDate: jst("2026-11-22"),
      amount: 500,
      method: "BANK_TRANSFER",
      sourceType: "CASH_RECEIPT",
      sourceId: "CR-1",
      approvalStatus: "APPROVED",
      ...audit,
    });
    await seedCashReceipt("CR-LINKED", { receiptDate: "2026-11-15", amount: 7000, status: "LINKED" });
    await seedCashReceipt("CR-PENDING", { receiptDate: "2026-11-15", amount: 7000, approvalStatus: "PENDING" });
    await seedCashReceipt("CR-FUTURE", { receiptDate: "2026-12-10", amount: 7000 });
    const body = await getJson(`?asOf=${AS_OF}`);
    expect(receivableRow(body, "P-1").unappliedReceipts).toBe(5000 - 2000 - 500);
    expect(body.totals.unappliedReceipts).toBe(2500);
  });

  it("行の無い取引先は出さない。合計行は行の合計と一致する", async () => {
    await seedBilling("BL-A", { billingDate: daysBefore(AS_OF, 5), total: 1000 });
    await seedBilling("BL-B", { partnerId: "P-2", billingDate: daysBefore(AS_OF, 100), total: 2000 });
    const body = await getJson(`?asOf=${AS_OF}`);
    expect(body.rows.map((r) => r.partnerId).sort()).toEqual(["P-1", "P-2"]);
    expect(body.totals.aging0To30).toBe(1000);
    expect(body.totals.aging91Plus).toBe(2000);
    expect(body.totals.billingBalance).toBe(3000);
    expect(body.rows.every((r) => typeof r.partnerName === "string")).toBe(true);
  });
});

describe("GET /api/analytics/balances: 買掛(payable)", () => {
  it("承認済みで未払い(UNPAID)の仕入を、計上日からの区分に入れる。返品・値引・赤伝は差し引く", async () => {
    await seedPurchase("PR-A", { recognitionDate: daysBefore(AS_OF, 31), total: 8000 });
    await seedPurchase("PR-RET", { recognitionDate: daysBefore(AS_OF, 10), total: 1000, documentType: "RETURN" });
    const body = await getJson(`?asOf=${AS_OF}&kind=payable`);
    const row = payableRow(body, "S-1");
    expect(row.aging31To60).toBe(8000);
    expect(row.aging0To30).toBe(-1000);
    expect(row.payableBalance).toBe(7000);
    expect(body.totals.payableBalance).toBe(7000);
  });

  it("支払済み(PAID)・承認前(DRAFT)・基準日後の仕入は含めない", async () => {
    await seedPurchase("PR-PAID", { recognitionDate: daysBefore(AS_OF, 5), total: 9000, paymentStatus: "PAID" });
    await seedPurchase("PR-DRAFT", { recognitionDate: daysBefore(AS_OF, 5), total: 9000, status: "DRAFT" });
    await seedPurchase("PR-FUTURE", { recognitionDate: "2026-12-10", total: 9000 });
    await seedPurchase("PR-OK", { recognitionDate: daysBefore(AS_OF, 95), total: 4000 });
    const body = await getJson(`?asOf=${AS_OF}&kind=payable`);
    expect(payableRow(body, "S-1").payableBalance).toBe(4000);
    expect(payableRow(body, "S-1").aging91Plus).toBe(4000);
  });

  it("買掛の区分の境界(90/91日)", async () => {
    await seedPurchase("PR-90", { recognitionDate: daysBefore(AS_OF, 90), total: 100 });
    await seedPurchase("PR-91", { recognitionDate: daysBefore(AS_OF, 91), total: 1000 });
    const row = payableRow(await getJson(`?asOf=${AS_OF}&kind=payable`), "S-1");
    expect(row.aging61To90).toBe(100);
    expect(row.aging91Plus).toBe(1000);
  });

  it("仮払(未紐づけの支払): 未紐づけ・承認済みの単体支払から返金を差し引く。紐づけ済みは含めない。注記(一部払いは表せない)を返す", async () => {
    await seedDisbursement("CD-1", { disbursementDate: "2026-11-10", amount: 4000 });
    await db.insert(schema.refunds).values({
      id: "RF-D1",
      direction: "FROM_SUPPLIER",
      partnerId: "S-1",
      refundDate: jst("2026-11-12"),
      amount: 1000,
      method: "BANK_TRANSFER",
      sourceType: "CASH_DISBURSEMENT",
      sourceId: "CD-1",
      approvalStatus: "APPROVED",
      ...audit,
    });
    await seedDisbursement("CD-LINKED", { disbursementDate: "2026-11-10", amount: 9000, status: "LINKED" });
    const body = await getJson(`?asOf=${AS_OF}&kind=payable`);
    expect(payableRow(body, "S-1").unappliedDisbursements).toBe(3000);
    expect(body.totals.unappliedDisbursements).toBe(3000);
    if (body.kind !== "payable") throw new Error("payable expected");
    expect(body.notes.join("")).toContain("一部だけ支払った");
  });
});

describe("GET /api/analytics/balances: 支払期日からの区分", () => {
  // 取引先の締め日・支払月・支払日を設定する(締め 20 日・翌月 10 日払い など)
  async function setTerms(id: string, closingDay: number | null, paymentMonthOffset: number | null, paymentDay: number | null) {
    await db
      .update(schema.partners)
      .set({ closingDay, paymentMonthOffset, paymentDay })
      .where(eq(schema.partners.id, id));
  }

  it("売掛: 請求日の月から支払期日を求め、期日前・超過の区分に入れる。期日未設定の取引先は期日未設定へ", async () => {
    await setTerms("P-1", 20, 1, 10);
    await seedBilling("BL-D1", { billingDate: "2026-11-10", total: 1000 }); // 請求日 11/10 → 期日 12/10(未到来)
    await seedBilling("BL-D2", { billingDate: "2026-10-05", total: 2000 }); // 請求日 10/5 → 期日 11/10(24日超過)
    await seedBilling("BL-D3", { billingDate: "2026-09-15", total: 16000 }); // 請求日 9/15 → 期日 10/10(55日超過)
    await seedBilling("BL-D4", { billingDate: "2026-08-01", total: 4000 }); // 請求日 8/1 → 期日 9/10(85日超過)
    await seedBilling("BL-D5", { billingDate: "2026-05-01", total: 8000 }); // 請求日 5/1 → 期日 6/10(177日超過)
    await seedBilling("BL-NOTERMS", { partnerId: "P-2", billingDate: "2026-11-01", total: 500 });

    const body = await getJson(`?asOf=${AS_OF}&kind=receivable`);
    const row = receivableRow(body, "P-1");
    expect(row.dueNotYet).toBe(1000);
    expect(row.dueOverdue1To30).toBe(2000);
    expect(row.dueOverdue31To60).toBe(16000);
    expect(row.dueOverdue61To90).toBe(4000);
    expect(row.dueOverdue91Plus).toBe(8000);
    expect(row.dueUnset).toBe(0);
    // 期日の区分の合計は請求残と一致する。売上日(請求日)の区分は従来どおり
    expect(row.dueNotYet + row.dueOverdue1To30 + row.dueOverdue31To60 + row.dueOverdue61To90 + row.dueOverdue91Plus).toBe(
      row.billingBalance,
    );
    // 売上日(請求日)からの区分: 24日・60日・80日・125日・217日
    expect(row.aging0To30).toBe(1000);
    expect(row.aging31To60).toBe(2000);
    expect(row.aging61To90).toBe(16000);
    expect(row.aging91Plus).toBe(4000 + 8000);

    const noTerms = receivableRow(body, "P-2");
    expect(noTerms.dueUnset).toBe(500);
    expect(noTerms.dueNotYet + noTerms.dueOverdue1To30).toBe(0);
    expect(body.totals.dueUnset).toBe(500);
    expect(body.totals.dueOverdue31To60).toBe(16000);
  });

  it("売掛: 請求日が締め日(20 日)を過ぎても 1 か月ずれない(締め日は使わず、請求日の月から支払月・支払日で求める)", async () => {
    await setTerms("P-1", 20, 1, 10); // 締め 20 日・翌月 10 日払い
    await seedBilling("BL-21", { billingDate: "2026-10-21", total: 3000 }); // 期日 11/10(締め判定なら 12/10 で未到来になる)
    await setTerms("P-2", null, 1, 10); // 締め日が未設定でも、支払月・支払日があれば期日を求める
    await seedBilling("BL-NULLCLOSE", { partnerId: "P-2", billingDate: "2026-10-21", total: 700 }); // 期日 11/10(24日超過)
    const body = await getJson(`?asOf=${AS_OF}&kind=receivable`);
    expect(receivableRow(body, "P-1").dueOverdue1To30).toBe(3000);
    expect(receivableRow(body, "P-1").dueNotYet).toBe(0);
    expect(receivableRow(body, "P-2").dueOverdue1To30).toBe(700);
    expect(receivableRow(body, "P-2").dueUnset).toBe(0);
  });

  it("買掛: 仕入日から締め・支払期日を求める。月末締め・月末払いの期日超過、期日未設定", async () => {
    await setTerms("S-1", 31, 1, 0); // 月末締め・翌月末払い
    await db.insert(schema.partners).values({ id: "S-2", name: "仕入先B", ...audit });
    await seedPurchase("PR-OVER", { recognitionDate: "2026-10-15", total: 5000 }); // 締め 10/31 → 期日 11/30(4日超過)
    await seedPurchase("PR-FUT", { recognitionDate: "2026-12-02", total: 300 }); // 締め 12/31 → 期日 1/31(未到来)
    await seedPurchase("PR-UNSET", { partnerId: "S-2", recognitionDate: "2026-11-01", total: 1000 });

    const body = await getJson(`?asOf=${AS_OF}&kind=payable`);
    const row = payableRow(body, "S-1");
    expect(row.dueOverdue1To30).toBe(5000);
    expect(row.dueNotYet).toBe(300);
    expect(row.dueUnset).toBe(0);
    expect(row.dueNotYet + row.dueOverdue1To30 + row.dueOverdue31To60 + row.dueOverdue61To90 + row.dueOverdue91Plus).toBe(
      row.payableBalance,
    );
    expect(payableRow(body, "S-2").dueUnset).toBe(1000);
    expect(body.totals.dueUnset).toBe(1000);
    expect(body.totals.dueOverdue1To30).toBe(5000);
  });

  it("基準日の当日が期日の残は、期日前に入る(期日超過 0 日は作らない)", async () => {
    await setTerms("P-1", 20, 0, 4); // 請求日の月の 4 日払い
    await seedBilling("BL-TODAY", { billingDate: "2026-12-04", total: 700 }); // 期日 12/4(当日)
    await seedBilling("BL-DUE", { billingDate: "2026-11-10", total: 900 }); // 期日 11/4(超過 30 日)
    const row = receivableRow(await getJson(`?asOf=${AS_OF}`), "P-1");
    expect(row.dueNotYet).toBe(700);
    expect(row.dueOverdue1To30).toBe(900);
  });
});

describe("GET /api/analytics/balances: 入力・権限・応答の形", () => {
  it("kind の省略時は売掛、asOf の省略時は今日(日本時間)で応答する", async () => {
    const body = await getJson("");
    expect(body.kind).toBe("receivable");
    expect(body.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("基準日が実在しない日付・形式が違う時は 400", async () => {
    expect((await get("?asOf=2026-02-30")).status).toBe(400);
    expect((await get("?asOf=2026/12/04")).status).toBe(400);
  });

  it("kind が receivable / payable 以外の時は 400", async () => {
    expect((await get(`?asOf=${AS_OF}&kind=other`)).status).toBe(400);
  });

  it("画面の read 権限が無いユーザーは 403", async () => {
    const cookie = await seedUserWithScreenPermissions("user-noperm", ["sales_orders:read"]);
    const ctx = createExecutionContext();
    const res = await analyticsBalancesRouterBase.request(`/?asOf=${AS_OF}`, { headers: { Cookie: cookie } }, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(403);
  });

  it("応答は shared の定義(売掛・買掛とも)に合う", async () => {
    await seedBilling("BL-S", { billingDate: daysBefore(AS_OF, 40), total: 5000, billingType: "ADVANCE" });
    await seedInvoice("SI-S", { invoiceDate: "2026-11-30", total: 1000 });
    await seedCashReceipt("CR-S", { receiptDate: "2026-11-15", amount: 300 });
    await seedPurchase("PR-S", { recognitionDate: daysBefore(AS_OF, 40), total: 2000 });
    await seedDisbursement("CD-S", { disbursementDate: "2026-11-10", amount: 400 });

    for (const kind of ["receivable", "payable"]) {
      const ctx = createExecutionContext();
      const res = await analyticsBalancesRouter.request(
        `/?asOf=${AS_OF}&kind=${kind}`,
        {},
        validatingEnv,
        ctx,
      );
      await waitOnExecutionContext(ctx);
      expect(res.status).toBe(200);
      const json = await res.json();
      const parsed = v.safeParse(balancesResponseSchema, json);
      expect(parsed.success).toBe(true);
    }
  });
});

// BUG-143・BUG-144: 基準日の時点の残(後からの入金・返金・紐づけ・支払を戻す)と、発行済みだけを売掛にする
describe("GET /api/analytics/balances: 基準日時点の残(BUG-143・BUG-144)", () => {
  const PAST = "2026-11-25";

  // 請求の明細で売上に紐づける
  async function seedBillingItem(id: string, billingHeaderId: string, salesInvoiceId: string, amount: number) {
    await db.insert(schema.billingItems).values({ id, billingHeaderId, salesInvoiceId, amount, taxAmount: 0 });
  }

  async function seedReceipt(
    id: string,
    opts: {
      billingHeaderId: string;
      amount: number;
      receivedDate: string;
      reconciledAt: string;
      adjustmentAmount?: number;
      approvalStatus?: string;
      cashReceiptId?: string;
    },
  ) {
    await db.insert(schema.paymentReceipts).values({
      id,
      billingHeaderId: opts.billingHeaderId,
      receivedDate: jst(opts.receivedDate),
      amount: opts.amount,
      adjustmentAmount: opts.adjustmentAmount ?? 0,
      method: "BANK_TRANSFER",
      reconciledById: "user-001",
      reconciledAt: jst(opts.reconciledAt),
      approvalStatus: opts.approvalStatus ?? "APPROVED",
      cashReceiptId: opts.cashReceiptId ?? null,
    });
  }

  async function seedBillingRefund(id: string, billingHeaderId: string, amount: number, refundDate: string, createdAt: string) {
    await db.insert(schema.refunds).values({
      id,
      direction: "TO_CUSTOMER",
      partnerId: "P-1",
      refundDate: jst(refundDate),
      amount,
      method: "BANK_TRANSFER",
      sourceType: "BILLING",
      sourceId: billingHeaderId,
      approvalStatus: "APPROVED",
      ...audit,
      createdAt: jst(createdAt),
    });
  }

  async function seedPaymentHeader(id: string, paymentDate: string, createdAt: string) {
    await db.insert(schema.paymentHeaders).values({
      id,
      partnerId: "S-1",
      paymentDate: jst(paymentDate),
      mode: "PER_TRANSACTION",
      status: "ISSUED",
      totalAmount: 0,
      taxAmount: 0,
      ...audit,
      createdAt: jst(createdAt),
    });
  }

  it("発行済み以外の請求(下書き・承認申請中・承認済み)は売掛に入れず、紐づく売上は未請求に出す", async () => {
    for (const [i, status] of ["DRAFT", "PENDING_APPROVAL", "APPROVED"].entries()) {
      await seedBilling(`BL-${status}`, { billingDate: daysBefore(AS_OF, 5), total: 1000 * (i + 1), status });
      await seedInvoice(`SI-${status}`, { invoiceDate: "2026-11-30", total: 1000 * (i + 1), billingStatus: "BILLED" });
      await seedBillingItem(`BI-${status}`, `BL-${status}`, `SI-${status}`, 1000 * (i + 1));
    }
    const body = await getJson(`?asOf=${AS_OF}`);
    expect(receivableRow(body, "P-1").billingBalance).toBe(0);
    expect(body.totals.billingBalance).toBe(0);
    expect(body.totals.unbilledSales).toBe(1000 + 2000 + 3000);
  });

  it("発行済みの請求は売掛に入り、紐づく売上は未請求に出さない(BILLED の売上は二重に数えない)", async () => {
    await seedBilling("BL-ISSUED", { billingDate: daysBefore(AS_OF, 5), total: 5000 });
    await seedInvoice("SI-ISSUED", { invoiceDate: "2026-11-30", total: 5000, billingStatus: "BILLED" });
    await seedBillingItem("BI-ISSUED", "BL-ISSUED", "SI-ISSUED", 5000);
    // 元が UNBILLED のままでも、発行済みの請求に入っていれば未請求には出さない
    await seedInvoice("SI-ISSUED-UNBILLED", { invoiceDate: "2026-11-30", total: 700, billingStatus: "UNBILLED" });
    await seedBillingItem("BI-ISSUED-2", "BL-ISSUED", "SI-ISSUED-UNBILLED", 700);
    const body = await getJson(`?asOf=${AS_OF}`);
    expect(receivableRow(body, "P-1").billingBalance).toBe(5000);
    expect(body.totals.unbilledSales).toBe(0);
  });

  it("基準日より後の請求日の請求は売掛に入れず、紐づく売上は未請求のまま", async () => {
    await seedBilling("BL-LATER", { billingDate: "2026-12-10", total: 4000 });
    await seedInvoice("SI-LATER", { invoiceDate: "2026-11-30", total: 4000, billingStatus: "BILLED" });
    await seedBillingItem("BI-LATER", "BL-LATER", "SI-LATER", 4000);
    const body = await getJson(`?asOf=${AS_OF}`);
    expect(receivableRow(body, "P-1").billingBalance).toBe(0);
    expect(body.totals.unbilledSales).toBe(4000);
  });

  it("基準日より後の入金は、基準日の残に戻す", async () => {
    await seedBilling("BL-R1", { billingDate: "2026-11-10", total: 10000, reconciled: 4000 });
    await seedReceipt("PR-AFTER", { billingHeaderId: "BL-R1", amount: 4000, receivedDate: "2026-11-28", reconciledAt: "2026-11-28" });
    expect(receivableRow(await getJson(`?asOf=${PAST}`), "P-1").billingBalance).toBe(10000);
    expect(receivableRow(await getJson(`?asOf=${AS_OF}`), "P-1").billingBalance).toBe(6000);
  });

  it("基準日より前に入金日があり、後から記録した入金は、基準日の残から引く", async () => {
    await seedBilling("BL-R2", { billingDate: "2026-11-10", total: 10000, reconciled: 4000 });
    await seedReceipt("PR-BACKDATED", { billingHeaderId: "BL-R2", amount: 4000, receivedDate: "2026-11-20", reconciledAt: "2026-11-28" });
    expect(receivableRow(await getJson(`?asOf=${PAST}`), "P-1").billingBalance).toBe(6000);
  });

  it("基準日より後の承認申請中の入金は、基準日の残に戻す(承認申請中の分は今も残から引く)", async () => {
    await seedBilling("BL-R3", { billingDate: "2026-11-10", total: 10000 });
    await seedReceipt("PR-PEND-AFTER", {
      billingHeaderId: "BL-R3",
      amount: 2000,
      receivedDate: "2026-11-28",
      reconciledAt: "2026-11-28",
      approvalStatus: "PENDING",
    });
    expect(receivableRow(await getJson(`?asOf=${PAST}`), "P-1").billingBalance).toBe(10000);
    expect(receivableRow(await getJson(`?asOf=${AS_OF}`), "P-1").billingBalance).toBe(8000);
  });

  it("基準日より後の差額(adjustment)を含む入金は、差額も含めて基準日の残に戻す", async () => {
    await seedBilling("BL-R4", { billingDate: "2026-11-10", total: 10000, reconciled: 3500 });
    await seedReceipt("PR-ADJ", {
      billingHeaderId: "BL-R4",
      amount: 3000,
      adjustmentAmount: 500,
      receivedDate: "2026-11-28",
      reconciledAt: "2026-11-28",
    });
    expect(receivableRow(await getJson(`?asOf=${PAST}`), "P-1").billingBalance).toBe(10000);
  });

  it("単体入金を後から紐づけた入金: 紐づけ前の基準日は、仮受に残り請求残は全額のまま", async () => {
    await seedBilling("BL-R5", { billingDate: "2026-11-10", total: 10000, reconciled: 4000 });
    await seedCashReceipt("CR-LINKED-AFTER", { receiptDate: "2026-11-15", amount: 4000, status: "LINKED" });
    await db.update(schema.cashReceipts).set({ linkedAt: jst("2026-11-28") }).where(eq(schema.cashReceipts.id, "CR-LINKED-AFTER"));
    await seedReceipt("PR-LINK", {
      billingHeaderId: "BL-R5",
      amount: 4000,
      receivedDate: "2026-11-15",
      reconciledAt: "2026-11-28",
      cashReceiptId: "CR-LINKED-AFTER",
    });
    const body = await getJson(`?asOf=${PAST}`);
    expect(receivableRow(body, "P-1").billingBalance).toBe(10000);
    expect(body.totals.unappliedReceipts).toBe(4000);
    // 基準日の後の今日は、紐づけ済みで仮受は 0、請求残は 6000
    const today = await getJson(`?asOf=${AS_OF}`);
    expect(today.totals.unappliedReceipts).toBe(0);
    expect(receivableRow(today, "P-1").billingBalance).toBe(6000);
  });

  it("基準日より後の返金は、基準日の残から引く(基準日より前の返金は今と同じく数える)", async () => {
    await seedBilling("BL-R6", { billingDate: "2026-11-10", total: 10000, reconciled: 3000 });
    await seedReceipt("PR-R6", { billingHeaderId: "BL-R6", amount: 4000, receivedDate: "2026-11-10", reconciledAt: "2026-11-10" });
    await seedBillingRefund("RF-R6", "BL-R6", 1000, "2026-11-28", "2026-11-28");
    expect(receivableRow(await getJson(`?asOf=${PAST}`), "P-1").billingBalance).toBe(6000);
    expect(receivableRow(await getJson(`?asOf=${AS_OF}`), "P-1").billingBalance).toBe(7000);
  });

  it("今日の基準日では、未来日付の入金を今日記録していれば今と同じく消込に数える", async () => {
    await seedBilling("BL-TODAY", { billingDate: "2026-11-10", total: 10000, reconciled: 4000 });
    await seedReceipt("PR-FUTURE-RECORDED-TODAY", {
      billingHeaderId: "BL-TODAY",
      amount: 4000,
      receivedDate: "2026-12-10",
      reconciledAt: AS_OF,
    });
    expect(receivableRow(await getJson(`?asOf=${AS_OF}`), "P-1").billingBalance).toBe(6000);
  });

  it("基準日より後の支払に紐づく仕入は、基準日の時点で未払い。今日の基準日では支払済み", async () => {
    await seedPurchase("PR-PAID-AFTER", { recognitionDate: "2026-11-10", total: 9000, paymentStatus: "PAID" });
    await seedPaymentHeader("PH-AFTER", "2026-11-28", "2026-11-28");
    await db.insert(schema.paymentHeaderItems).values({
      id: "PHI-AFTER",
      paymentHeaderId: "PH-AFTER",
      purchaseRecognitionId: "PR-PAID-AFTER",
      amount: 9000,
      taxAmount: 0,
    });
    expect(payableRow(await getJson(`?asOf=${PAST}&kind=payable`), "S-1").payableBalance).toBe(9000);
    expect((await getJson(`?asOf=${AS_OF}&kind=payable`)).totals.payableBalance).toBe(0);
  });

  it("将来日付の支払を基準日より前に作っていた時、今日の基準日では支払済みのまま(今日の結果を変えない)", async () => {
    await seedPurchase("PR-FUTURE-PAY", { recognitionDate: "2026-11-10", total: 9000, paymentStatus: "PAID" });
    await seedPaymentHeader("PH-FUTURE", "2026-12-10", "2026-12-01");
    await db.insert(schema.paymentHeaderItems).values({
      id: "PHI-FUTURE",
      paymentHeaderId: "PH-FUTURE",
      purchaseRecognitionId: "PR-FUTURE-PAY",
      amount: 9000,
      taxAmount: 0,
    });
    expect((await getJson(`?asOf=${AS_OF}&kind=payable`)).totals.payableBalance).toBe(0);
    // 基準日が 11-25 の時は、支払日・作成日時ともに後なので未払い
    expect((await getJson(`?asOf=${PAST}&kind=payable`)).totals.payableBalance).toBe(9000);
  });

  it("基準日より後に紐づけた単体支払は、基準日の仮払に残る", async () => {
    await seedDisbursement("CD-LINKED-AFTER", { disbursementDate: "2026-11-15", amount: 4000, status: "LINKED" });
    await db
      .update(schema.cashDisbursements)
      .set({ linkedAt: jst("2026-11-28") })
      .where(eq(schema.cashDisbursements.id, "CD-LINKED-AFTER"));
    expect((await getJson(`?asOf=${PAST}&kind=payable`)).totals.unappliedDisbursements).toBe(4000);
    expect((await getJson(`?asOf=${AS_OF}&kind=payable`)).totals.unappliedDisbursements).toBe(0);
  });

  it("手入力の明細(売上・仕入に紐づかない行)があっても、未請求と買掛の数え方は変わらない", async () => {
    // 請求の手入力の明細は sales_invoice_id が NULL。NOT IN に NULL が入ると、全ての売上が「請求済み」に数えられてしまう
    await seedBilling("BL-MANUAL", { billingDate: "2026-11-10", total: 3000 });
    await db.insert(schema.billingItems).values({
      id: "BI-MANUAL",
      billingHeaderId: "BL-MANUAL",
      salesInvoiceId: null,
      itemName: "手入力",
      amount: 3000,
      taxAmount: 0,
    });
    await seedInvoice("SI-MANUAL-UNBILLED", { invoiceDate: "2026-11-20", total: 800 });
    // 支払の手入力の明細は purchase_recognition_id が NULL。未払いの仕入には影響しない
    await seedPurchase("PR-MANUAL-UNPAID", { recognitionDate: "2026-11-10", total: 500 });
    await seedPaymentHeader("PH-MANUAL", "2026-11-28", "2026-11-28");
    await db.insert(schema.paymentHeaderItems).values({
      id: "PHI-MANUAL",
      paymentHeaderId: "PH-MANUAL",
      purchaseRecognitionId: null,
      itemName: "手入力",
      amount: 1000,
      taxAmount: 0,
    });
    const body = await getJson(`?asOf=${PAST}`);
    expect(receivableRow(body, "P-1").billingBalance).toBe(3000);
    expect(body.totals.unbilledSales).toBe(800);
    expect(payableRow(await getJson(`?asOf=${PAST}&kind=payable`), "S-1").payableBalance).toBe(500);
  });
});
