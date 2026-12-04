import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import * as journalSchema from "../../../db/journal-schema";
import * as v from "valibot";
import { journalSourcesRouter as journalSourcesRouterBase } from "./index";
import { asUserWithScreenPermissions, ACCOUNTING_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import {
  journalSourceListResponseSchema,
  journalSourcePostResponseSchema,
  journalSourcePreviewResponseSchema,
} from "shared/admin/journal-sources";


// TSK-019 段階D(テスト時の検査): 伝票を選んで仕訳にする API の応答が、shared の定義(valibot)に合うことを確かめる
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
// TSK-008: 書き込みの API は画面の権限を確かめるため、会計の画面の権限を持つユーザーとして呼ぶ
const journalSourcesRouter = asUserWithScreenPermissions(journalSourcesRouterBase, ACCOUNTING_SCREEN_RESOURCES);

const mainDb = drizzle(env.DB, { schema });
const journalDb = drizzle(env.DB_JOURNAL, { schema: journalSchema });
const now = new Date();
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

async function request(path: string, init?: RequestInit) {
  const ctx = createExecutionContext();
  const res = await journalSourcesRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const getList = async (query: string) => {
  const res = await request(`/?${query}`);
  return { res, body: (await res.json()) as any };
};
const post = (kind: string, sourceRefId: string) =>
  request("/post", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, sourceRefId }),
  });

async function enableRules() {
  await mainDb.insert(schema.journalPostingRules).values([
    { eventType: "RECEIPT", cashAccountCode: "1111", receivableAccountCode: "1131", enabled: true },
    { eventType: "DISBURSEMENT", payableAccountCode: "2101", cashAccountCode: "1111", enabled: true },
    { eventType: "ADVANCE_RECEIPT", cashAccountCode: "1111", advanceReceivedAccountCode: "2201", enabled: true },
    // REQ-030 手順3: 単体入金(現金預金 / 仮受金)と紐づけの振替(仮受金 / 売掛金)。仮受金の役割別の科目は無いため組で設定する
    { eventType: "TEMPORARY_RECEIPT", enabled: true },
    { eventType: "TEMPORARY_RECEIPT_CLEARING", enabled: true },
  ]);
  await mainDb.insert(schema.journalPostingPatterns).values([
    { eventType: "TEMPORARY_RECEIPT", documentType: "DEFAULT", lineKind: "BODY", debitAccountCode: "1111", creditAccountCode: "2191" },
    { eventType: "TEMPORARY_RECEIPT_CLEARING", documentType: "DEFAULT", lineKind: "BODY", debitAccountCode: "2191", creditAccountCode: "1131" },
  ]);
}

beforeEach(async () => {
  await journalDb.delete(journalSchema.journalLines);
  await journalDb.delete(journalSchema.journalBatches);
  await mainDb.delete(schema.journalPostingEvents);
  await mainDb.delete(schema.journalPostingPatterns);
  await mainDb.delete(schema.journalPostingRules);
  await mainDb.delete(schema.paymentReceipts);
  await mainDb.delete(schema.paymentDisbursements);
  await mainDb.delete(schema.cashReceipts);
  await mainDb.delete(schema.billingHeaders);
  await mainDb.delete(schema.paymentHeaders);
  await mainDb.delete(schema.accounts);
  await mainDb.delete(schema.partners);
  await mainDb.delete(schema.users);

  await mainDb.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await mainDb.insert(schema.accounts).values(
    [
      ["1111", "現金預金"],
      ["1131", "売掛金"],
      ["2101", "買掛金"],
      ["2201", "前受金"],
      ["2191", "仮受金"],
    ].map(([code, name]) => ({ code, name, status: "active", ...audit })),
  );
  await mainDb.insert(schema.partners).values([
    { id: "P-1", name: "得意先A", ...audit },
    { id: "P-2", name: "得意先B", ...audit },
  ]);
  await mainDb.insert(schema.billingHeaders).values([
    { id: "BL-1", partnerId: "P-1", billingDate: now, mode: "PERIODIC", ...audit },
    { id: "BL-2", partnerId: "P-2", billingDate: now, mode: "PERIODIC", ...audit },
  ]);
  await mainDb.insert(schema.cashReceipts).values({
    id: "CR-1",
    partnerId: "P-1",
    receiptDate: new Date("2026-09-03"),
    amount: 3000,
    ...audit,
  });
  await mainDb.insert(schema.paymentReceipts).values([
    { id: "PR-1", billingHeaderId: "BL-1", receivedDate: new Date("2026-09-01"), amount: 10000, reconciledById: "EMP001", reconciledAt: now },
    { id: "PR-2", billingHeaderId: "BL-2", receivedDate: new Date("2026-09-10"), amount: 5000, reconciledById: "EMP001", reconciledAt: now },
    // 単体入金の紐づけで作られた入金消込(仕訳の対象外)
    { id: "PR-3", billingHeaderId: "BL-1", receivedDate: new Date("2026-09-03"), amount: 3000, cashReceiptId: "CR-1", reconciledById: "EMP001", reconciledAt: now },
    // 金額0円は対象外
    { id: "PR-4", billingHeaderId: "BL-1", receivedDate: new Date("2026-09-04"), amount: 0, reconciledById: "EMP001", reconciledAt: now },
  ]);
  await mainDb.insert(schema.paymentHeaders).values({
    id: "PAY-1",
    partnerId: "P-2",
    paymentDate: now,
    mode: "PERIODIC",
    ...audit,
  });
  await mainDb.insert(schema.paymentDisbursements).values({
    id: "PD-1",
    paymentHeaderId: "PAY-1",
    paidDate: new Date("2026-09-05"),
    amount: 7000,
    reconciledById: "EMP001",
    reconciledAt: now,
  });
});

describe("伝票を選んで仕訳にする API の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / (未転記の一覧)の応答は journalSourceListResponseSchema に合う", async () => {
    const res = await request("/?kind=payment_receipt");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(journalSourceListResponseSchema, body).success).toBe(true);
  });

  it("POST /preview(仕訳の確認)の応答は journalSourcePreviewResponseSchema に合う", async () => {
    await enableRules();
    const res = await request("/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "payment_receipt", sourceRefId: "PR-1" }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(journalSourcePreviewResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /post の応答(新規転記・既に仕訳済みの両方)は journalSourcePostResponseSchema に合う", async () => {
    await enableRules();
    const body1 = await (await post("payment_receipt", "PR-1")).json();
    expect(body1).toMatchObject({ success: true, status: "POSTED" });
    expect(v.safeParse(journalSourcePostResponseSchema, body1).success).toBe(true);

    const body2 = await (await post("payment_receipt", "PR-1")).json();
    expect(body2).toMatchObject({ success: true, status: "ALREADY_POSTED" });
    expect(v.safeParse(journalSourcePostResponseSchema, body2).success).toBe(true);
  });
});
