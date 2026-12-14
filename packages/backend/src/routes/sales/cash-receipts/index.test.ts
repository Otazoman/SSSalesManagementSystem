import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { cashReceiptsRouter as cashReceiptsRouterBase } from "./index";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、販売の画面の権限を持つユーザーとして呼ぶ
const cashReceiptsRouter = asUserWithScreenPermissions(cashReceiptsRouterBase, SALES_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-10T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

beforeEach(async () => {
  await db.delete(schema.refunds);
  await db.delete(schema.paymentReceipts);
  await db.delete(schema.cashReceipts);
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));

  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "emp001@example.com",
    name: "テスト",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values([
    { id: "P-1", name: "取引先1", type: "CUSTOMER", ...audit },
    { id: "P-2", name: "取引先2", type: "CUSTOMER", ...audit },
  ]);
});

async function seedBilling(id: string, partnerId = "P-1", totalAmount = 11000) {
  await db.insert(schema.billingHeaders).values({
    id,
    partnerId,
    billingDate: now,
    mode: "PER_TRANSACTION",
    // BUG-051: 未発行(下書き)の請求には入金を紐づけできないため、発行済みの請求を用意する
    status: "ISSUED",
    totalAmount,
    taxAmount: 0,
    reconciledAmount: 0,
    reconciliationStatus: "UNRECONCILED",
    ...audit,
  });
}

async function call(path: string, method = "GET", body?: unknown) {
  const ctx = createExecutionContext();
  const res = await cashReceiptsRouter.request(
    path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function register(overrides: Record<string, unknown> = {}) {
  const res = await call("/register", "POST", {
    partnerId: "P-1",
    receiptDate: "2026-09-10",
    amount: 5000,
    method: "BANK_TRANSFER",
    memo: "手入力の入金",
    ...overrides,
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: string }).id;
}

describe("追加要望L-1-a: 単体入金", () => {
  it("請求を介さずに入金を登録でき、伝票番号が自動採番され、一覧・詳細で取得できる", async () => {
    const id = await register();
    expect(id).toMatch(/^RV/);

    const detail = (await (await call(`/${id}`)).json()) as any;
    expect(detail).toMatchObject({ id, partnerId: "P-1", amount: 5000, status: "UNLINKED", billingHeaderId: null });

    const list = (await (await call("/")).json()) as any[];
    expect(list.map((r) => r.id)).toEqual([id]);
  });

  it("入力不正(金額0以下・存在しない取引先・日付不正)は400", async () => {
    expect((await call("/register", "POST", { partnerId: "P-1", receiptDate: "2026-09-10", amount: 0 })).status).toBe(400);
    expect((await call("/register", "POST", { partnerId: "NOPE", receiptDate: "2026-09-10", amount: 100 })).status).toBe(400);
    expect((await call("/register", "POST", { partnerId: "P-1", receiptDate: "xxxx", amount: 100 })).status).toBe(400);
    expect((await call("/register", "POST", { partnerId: "P-1", amount: 100 })).status).toBe(400);
  });

  it("取引先・状態・期間で絞り込める", async () => {
    await register({ receiptDate: "2026-09-01" });
    await register({ partnerId: "P-2", receiptDate: "2026-09-15" });
    expect(((await (await call("/?partnerId=P-2")).json()) as any[]).length).toBe(1);
    expect(((await (await call("/?startDate=2026-09-10")).json()) as any[]).length).toBe(1);
    expect(((await (await call("/?endDate=2026-09-01")).json()) as any[]).length).toBe(1);
    expect(((await (await call("/?status=LINKED")).json()) as any[]).length).toBe(0);
    expect(((await (await call("/?status=UNLINKED")).json()) as any[]).length).toBe(2);
  });

  it("請求へ紐づけると既存の入金消込ロジックで消込され(一部消込→完了)、紐づけ済みになる", async () => {
    await seedBilling("BL-1", "P-1", 11000);
    const first = await register({ amount: 5000 });
    const res = await call(`/${first}/link`, "POST", { billingHeaderId: "BL-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ reconciledAmount: 5000, reconciliationStatus: "PARTIALLY_RECONCILED" });

    const linked = (await (await call(`/${first}`)).json()) as any;
    expect(linked).toMatchObject({ status: "LINKED", billingHeaderId: "BL-1" });
    const receipts = await db.select().from(schema.paymentReceipts).where(eq(schema.paymentReceipts.billingHeaderId, "BL-1"));
    expect(receipts).toHaveLength(1);
    expect(receipts[0].memo).toContain(first);
    // V-4: 単体入金由来の入金消込を判別できる(仕訳では現金を二重に計上しないため)
    expect(receipts[0].cashReceiptId).toBe(first);

    const second = await register({ amount: 6000 });
    const res2 = await call(`/${second}/link`, "POST", { billingHeaderId: "BL-1" });
    expect(await res2.json()).toMatchObject({ reconciledAmount: 11000, reconciliationStatus: "RECONCILED" });
  });

  it("取引先が違う請求・存在しない請求・既に紐づけ済みの入金は紐づけできない(消込は二重に行われない)", async () => {
    await seedBilling("BL-1", "P-1");
    await seedBilling("BL-2", "P-2");
    const id = await register();

    expect((await call(`/${id}/link`, "POST", { billingHeaderId: "BL-2" })).status).toBe(400);
    expect((await call(`/${id}/link`, "POST", { billingHeaderId: "NOPE" })).status).toBe(404);
    expect((await call(`/${id}/link`, "POST", {})).status).toBe(400);

    expect((await call(`/${id}/link`, "POST", { billingHeaderId: "BL-1" })).status).toBe(200);
    expect((await call(`/${id}/link`, "POST", { billingHeaderId: "BL-1" })).status).toBe(400);
    expect((await db.select().from(schema.paymentReceipts)).length).toBe(1);
  });

  it("未紐づけの入金のみ削除でき、紐づけ済みは400、存在しなければ404", async () => {
    await seedBilling("BL-1");
    const unlinked = await register();
    const linked = await register();
    await call(`/${linked}/link`, "POST", { billingHeaderId: "BL-1" });

    expect((await call(`/${linked}`, "DELETE")).status).toBe(400);
    expect((await call(`/${unlinked}`, "DELETE")).status).toBe(200);
    expect((await call(`/${unlinked}`)).status).toBe(404);
    expect((await call("/NOPE", "DELETE")).status).toBe(404);
  });

  it("CSVを出力できる(検索条件を反映)", async () => {
    await register({ memo: "メモ" });
    await register({ partnerId: "P-2" });
    const res = await call("/csv-download?partnerId=P-1");
    expect(res.status).toBe(200);
    const text = await res.text();
    const lines = text.split("\n");
    expect(lines[0]).toContain("id,partnerId,receiptDate,amount");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("P-1");
  });
});

describe("BUG-051: 単体入金の紐づけ(未発行の請求・未消込額の超過)", () => {
  it("未発行(下書き)の請求には紐づけできず、入金は未紐づけのまま(消込もされない)", async () => {
    await seedBilling("BL-1", "P-1", 11000);
    await db.update(schema.billingHeaders).set({ status: "DRAFT" }).where(eq(schema.billingHeaders.id, "BL-1"));
    const id = await register({ amount: 5000 });

    const res = await call(`/${id}/link`, "POST", { billingHeaderId: "BL-1" });

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("未発行");
    expect(((await (await call(`/${id}`)).json()) as any).status).toBe("UNLINKED");
    expect(await db.select().from(schema.paymentReceipts)).toHaveLength(0);
  });

  it("請求の未消込額を超える入金は紐づけできず、未紐づけ(前受金)のまま残る", async () => {
    await seedBilling("BL-1", "P-1", 11000);
    const id = await register({ amount: 12000 });

    const res = await call(`/${id}/link`, "POST", { billingHeaderId: "BL-1" });

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("未消込額");
    expect(((await (await call(`/${id}`)).json()) as any).status).toBe("UNLINKED");
    expect(await db.select().from(schema.paymentReceipts)).toHaveLength(0);
  });
});

describe("BUG-066: 取引停止の取引先", () => {
  it("取引停止の取引先への単体入金の登録は400", async () => {
    await db.insert(schema.partners).values({ id: "P-STOP", name: "停止先", type: "CUSTOMER", status: "suspended", ...audit });
    const res = await call("/register", "POST", {
      partnerId: "P-STOP",
      receiptDate: "2026-09-10",
      amount: 5000,
      method: "BANK_TRANSFER",
    });
    expect(res.status).toBe(400);
    expect(await db.select().from(schema.cashReceipts)).toHaveLength(0);
  });
});

// 19-13(0円の紐づけ): 返金で残りが0円になった単体入金は、請求へ紐づけできない(購買の単体支払と同じ判定・文言の形)
describe("全額の返金を行った単体入金は、請求へ紐づけできない", () => {
  it("返金で残りが0円の単体入金は紐づけを400で断り、未紐づけのまま残る", async () => {
    await seedBilling("BL-1", "P-1", 11000);
    const id = await register({ amount: 5000 });
    await db.insert(schema.refunds).values({
      id: "RF-1",
      direction: "TO_CUSTOMER",
      partnerId: "P-1",
      refundDate: now,
      amount: 5000,
      method: "BANK_TRANSFER",
      sourceType: "CASH_RECEIPT",
      sourceId: id,
      approvalStatus: "APPROVED",
      ...audit,
    });

    const res = await call(`/${id}/link`, "POST", { billingHeaderId: "BL-1" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ message: "全額の返金を行った単体入金は、請求へ紐づけできません" });
    const after = (await (await call(`/${id}`)).json()) as { status: string; billingHeaderId: string | null };
    expect(after).toMatchObject({ status: "UNLINKED", billingHeaderId: null });
  });
});

describe("BUG-161: 一覧が120件でも返金額が正しい行に付く", () => {
  it("120件の単体入金の一覧で、返金額(承認済・申請中の合計。差戻しは除く)が各行に正しく付く", async () => {
    const N = 120;
    const receiptRows = Array.from({ length: N }, (_, i) => ({
      id: `RV-B161-${i + 1}`,
      partnerId: "P-1",
      receiptDate: now,
      amount: (i + 1) * 100,
      method: "BANK_TRANSFER",
      status: "UNLINKED",
      approvalStatus: "APPROVED",
      ...audit,
    }));
    // 返金: 各入金に承認済みの返金(金額=番号×10)。10件ごとに申請中の返金(+1)、7件ごとに差戻しの返金(数えない)
    const refundRows = [
      ...Array.from({ length: N }, (_, i) => ({ id: `RF-B161-${i + 1}`, sourceId: `RV-B161-${i + 1}`, amount: (i + 1) * 10, approvalStatus: "APPROVED" })),
      ...Array.from({ length: N }, (_, i) => i + 1)
        .filter((n) => n % 10 === 0)
        .map((n) => ({ id: `RF-B161-P${n}`, sourceId: `RV-B161-${n}`, amount: 1, approvalStatus: "PENDING" })),
      ...Array.from({ length: N }, (_, i) => i + 1)
        .filter((n) => n % 7 === 0)
        .map((n) => ({ id: `RF-B161-R${n}`, sourceId: `RV-B161-${n}`, amount: 999, approvalStatus: "REMANDED" })),
    ];
    // D1 は1文のバインド変数が100個までのため、5件ずつに分けて登録する
    for (let i = 0; i < receiptRows.length; i += 5) {
      await db.insert(schema.cashReceipts).values(receiptRows.slice(i, i + 5));
    }
    for (let i = 0; i < refundRows.length; i += 5) {
      await db.insert(schema.refunds).values(
        refundRows.slice(i, i + 5).map((r) => ({
          ...r,
          direction: "TO_CUSTOMER",
          partnerId: "P-1",
          refundDate: now,
          method: "BANK_TRANSFER",
          sourceType: "CASH_RECEIPT",
          ...audit,
        })),
      );
    }

    const res = await call("/");
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<{ id: string; refundedAmount: number }>;
    expect(list).toHaveLength(N);
    for (const row of list) {
      const n = Number(row.id.replace("RV-B161-", ""));
      expect(row.refundedAmount, row.id).toBe(n * 10 + (n % 10 === 0 ? 1 : 0));
    }
  });
});
