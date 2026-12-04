import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { PaymentRepository } from "./payment.repository";
import { PaymentService } from "./payment.service";
import type { Env } from "../../../types/env";
import type { AppContext } from "../../../platform/http/app-context";
import { createTestRequestScope } from "../../../platform/http/request-scope.test-helper";

// #14-2⑥: 元々1121行あったpayment-crud.test.tsから、PaymentReconciliationService.recordDisbursement
// (消込ロジック)の部分を分割したもの。ソース(payment-reconciliation.service.ts)に対応する専用
// テストファイルが無かったため新設。ロジック変更なし。ヘルパー関数は既存の慣習
// (payment-csv.test.ts、sales-order-crud/workflow.service.test.ts)にならい、分割後の各
// ファイルにそのまま複製している(共通ファイル化はしない)。

const db = drizzle(env.DB, { schema });
const now = new Date();

function buildTestApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.use("*", async (c, next) => {
    const repo = new PaymentRepository(c.env.DB);
    c.set("service" as never, new PaymentService(repo, createTestRequestScope(env)) as never);
    await next();
  });
  return app;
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

function getService(c: AppContext): PaymentService {
  return c.get("service" as never) as PaymentService;
}

beforeEach(async () => {
  await db.delete(schema.paymentDisbursements);
  // REQ-030 手順4b: 過払いで作る単体支払(取引先を消す前に消す)
  await db.delete(schema.cashDisbursements);
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.purchaseRecognitionReceipts);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  // K-5-1: 検収記録連携テスト用
  await db.delete(schema.itemReceiptItems);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.taxCategories);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));

  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values([
    { id: "P-1", name: "取引先1", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
    { id: "P-2", name: "取引先2", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
  ]);

  // K-5-1: 検収記録連携テスト用マスタ
  await db.insert(schema.units).values({
    code: "PCS",
    name: "個",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.accounts).values({
    code: "ACC1",
    name: "仕入品目",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.items).values({
    id: "ITEM1",
    name: "テスト品目",
    baseUnitCode: "PCS",
    accountCode: "ACC1",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.warehouses).values({
    id: "WH1",
    name: "本社倉庫",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.locations).values({
    id: "LOC1",
    warehouseId: "WH1",
    name: "棚A",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.taxCategories).values({
    code: "TAX_10",
    name: "10%標準税率",
    taxType: "STANDARD",
    taxRate: 0.1,
  });
});

async function seedRecognition(
  id: string,
  overrides: Partial<typeof schema.purchaseRecognitions.$inferInsert> = {},
) {
  await db.insert(schema.purchaseRecognitions).values({
    id,
    partnerId: "P-1",
    recognitionDate: now,
    status: "APPROVED",
    documentType: "PURCHASE",
    totalAmount: 11000,
    taxAmount: 1000,
    paymentStatus: "UNPAID",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
    ...overrides,
  });
}

describe("PaymentReconciliationService.recordDisbursement: 消込ロジック", () => {
  async function createTestPayment(): Promise<string> {
    await seedRecognition("SR-1", { totalAmount: 10000, taxAmount: 1000 });
    const result = await withContext((c) =>
      getService(c).createPayment({
        partnerId: "P-1",
        mode: "PER_TRANSACTION",
        paymentDate: now.toISOString(),
        periodStart: null,
        periodEnd: null,
        title: null,
        memo: null,
        purchaseRecognitionIds: ["SR-1"],
      }),
    );
    return result.id as string;
  }

  it("一部支払の場合、reconciliationStatusはPARTIALLY_RECONCILEDになる", async () => {
    const paymentId = await createTestPayment();

    const result = await withContext((c) =>
      getService(c).recordDisbursement(paymentId, {
        paidDate: now.toISOString(),
        amount: 5000,
        method: "BANK_TRANSFER",
        memo: null,
      }),
    );

    expect(result.reconciledAmount).toBe(5000);
    expect(result.reconciliationStatus).toBe("PARTIALLY_RECONCILED");

    const header = await db
      .select()
      .from(schema.paymentHeaders)
      .where(eq(schema.paymentHeaders.id, paymentId));
    expect(header[0].reconciledAmount).toBe(5000);
    expect(header[0].reconciliationStatus).toBe("PARTIALLY_RECONCILED");
  });

  it("累計支払額が支払額に達した場合、reconciliationStatusはRECONCILEDになる", async () => {
    const paymentId = await createTestPayment();

    await withContext((c) =>
      getService(c).recordDisbursement(paymentId, {
        paidDate: now.toISOString(),
        amount: 6000,
        method: "BANK_TRANSFER",
        memo: null,
      }),
    );
    const result = await withContext((c) =>
      getService(c).recordDisbursement(paymentId, {
        paidDate: now.toISOString(),
        // BUG-051: 合計金額(税込 10,000)を超える分は記録しない(請求は前受金へ回す)ため、累計がちょうど合計になる金額にする
        amount: 4000,
        method: "CASH",
        memo: "残額支払",
      }),
    );

    expect(result.reconciledAmount).toBe(10000);
    expect(result.reconciliationStatus).toBe("RECONCILED");
  });

  it("対象の支払が存在しない場合は404", async () => {
    await expect(
      withContext((c) =>
        getService(c).recordDisbursement("NOPE", {
          paidDate: now.toISOString(),
          amount: 1000,
          method: "CASH",
          memo: null,
        }),
      ),
    ).rejects.toThrow("見つかりません");
  });

  // REQ-030 手順4b: 以前(BUG-051)は未消込額を超える支払を断っていた。承認機能が無効な時は、超えた分を仮払金(単体支払)として登録する
  it("REQ-030 手順4b: 未消込額を超える支払は、未消込額まで消込にし、超えた分を単体支払(仮払金)として登録する", async () => {
    const paymentId = await createTestPayment();
    const [header] = await db.select().from(schema.paymentHeaders).where(eq(schema.paymentHeaders.id, paymentId));

    const result = await withContext((c) =>
      getService(c).recordDisbursement(paymentId, {
        paidDate: now.toISOString(),
        amount: header.totalAmount + 1,
        method: "BANK_TRANSFER",
        memo: null,
      }),
    );
    expect(result).toMatchObject({ success: true, excessAmount: 1, reconciliationStatus: "RECONCILED" });
    const [d] = await db.select().from(schema.paymentDisbursements);
    expect(d.amount).toBe(header.totalAmount);
    const [cash] = await db.select().from(schema.cashDisbursements);
    expect(cash).toMatchObject({ partnerId: header.partnerId, amount: 1, status: "UNLINKED" });
  });

  // BUG-094: 支払額が0円(相殺・赤伝など)の支払は、0円の記録で完了にできる
  const zero = { paidDate: now.toISOString(), amount: 0, method: "BANK_TRANSFER", memo: null };

  it("BUG-094: 未消込額が0円の支払は、0円の記録で完了(RECONCILED)になる。2回目は消込済みとして拒否する", async () => {
    const paymentId = await createTestPayment();
    await db.update(schema.paymentHeaders).set({ totalAmount: 0, taxAmount: 0 }).where(eq(schema.paymentHeaders.id, paymentId));

    const result = await withContext((c) => getService(c).recordDisbursement(paymentId, zero));
    expect(result.reconciliationStatus).toBe("RECONCILED");

    await expect(withContext((c) => getService(c).recordDisbursement(paymentId, zero))).rejects.toThrow("既に消込済み");
  });

  it("BUG-094: 未消込額がある時の0円・マイナスの支払は拒否し、記録しない", async () => {
    const paymentId = await createTestPayment();
    await expect(withContext((c) => getService(c).recordDisbursement(paymentId, zero))).rejects.toThrow("1円以上");
    await expect(
      withContext((c) => getService(c).recordDisbursement(paymentId, { ...zero, amount: -100 })),
    ).rejects.toThrow("1円以上");
    const rows = await db.select().from(schema.paymentDisbursements).where(eq(schema.paymentDisbursements.paymentHeaderId, paymentId));
    expect(rows).toHaveLength(0);
  });

  // 19-13(支払の状態の確認): 請求の入金と同じく、承認申請中の支払には記録しない(承認が OFF の時も断る)
  it("承認申請中(PENDING_APPROVAL)の支払は、承認が OFF でも記録を400で断り、記録しない", async () => {
    const paymentId = await createTestPayment();
    await db.update(schema.paymentHeaders).set({ status: "PENDING_APPROVAL" }).where(eq(schema.paymentHeaders.id, paymentId));

    await expect(
      withContext((c) =>
        getService(c).recordDisbursement(paymentId, { paidDate: now.toISOString(), amount: 5000, method: "BANK_TRANSFER", memo: null }),
      ),
    ).rejects.toThrow("承認申請中の支払は記録できません");
    const rows = await db.select().from(schema.paymentDisbursements).where(eq(schema.paymentDisbursements.paymentHeaderId, paymentId));
    expect(rows).toHaveLength(0);
  });

  // 19-13(文言): 支払の承認が ON で未承認の支払は、請求と同じ形の文言で断る
  it("支払の承認が ON で未承認の支払は、承認を求める文言(請求と同じ形)で記録を断る", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_payment_approval_enabled: true }));
    try {
      const paymentId = await createTestPayment();
      await expect(
        withContext((c) =>
          getService(c).recordDisbursement(paymentId, { paidDate: now.toISOString(), amount: 5000, method: "BANK_TRANSFER", memo: null }),
        ),
      ).rejects.toThrow("承認機能が有効なため、承認された支払だけが支払を記録できます(先に承認を申請してください)");
    } finally {
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
    }
  });
});
