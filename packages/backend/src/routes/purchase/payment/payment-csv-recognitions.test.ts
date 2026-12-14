import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { Env } from "../../../types/env";
import { PaymentRepository } from "./payment.repository";
import { PaymentCsvService } from "./payment-csv.service";
import { PaymentCreateService } from "./payment-crud-create.service";
import { PurchaseRecognitionRepository } from "../recognitions/purchase-recognition.repository";
import { createTestRequestScope } from "../../../platform/http/request-scope.test-helper";
import type { RequestScope } from "../../../platform/http/request-scope";

// BUG-153: 支払の CSV 取込で仕入を支払済み(PAID)にし、同じ仕入を画面の支払登録から二重に選べないことを確かめる
// (取込が仕入を支払済みにしない/確認しないと、同じ仕入が二重に支払われるため)

const db = drizzle(env.DB, { schema });
const now = new Date();
const NL = String.fromCharCode(10);
const HEADER = "id,title,partnerId,paymentDate,mode,periodStart,periodEnd,status,totalAmount,taxAmount,reconciledAmount,reconciliationStatus,memo,purchaseRecognitionId,itemAmount,itemTaxAmount";

// 取込の1行(仕入1件・支払1件)。recId が空なら仕入を指定しない行
const row = (paymentId: string, partnerId: string, recId: string) =>
  [paymentId, "", partnerId, "2026-12-01", "PER_TRANSACTION", "", "", "DRAFT", "11000", "1000", "0", "UNRECONCILED", "", recId, "10000", "1000"].join(",");
const csv = (...rows: string[]) => [HEADER, ...rows].join(NL);

// 取込を実行する(BadRequestError などは投げ直す)
async function importCsv(text: string, scope: RequestScope = createTestRequestScope(env)) {
  const app = new Hono<{ Bindings: Env }>();
  let result: { success: boolean; message: string } | undefined;
  let error: unknown = null;
  app.get("/run", async (c) => {
    try {
      const service = new PaymentCsvService(new PaymentRepository(c.env.DB), scope);
      result = await service.bulkImportCsv(new File([text], "payment.csv", { type: "text/csv" }));
    } catch (e) {
      error = e;
    }
    return c.json({});
  });
  const ctx = createExecutionContext();
  await app.request("/run", {}, env, ctx);
  await waitOnExecutionContext(ctx);
  if (error) throw error;
  return result!;
}

async function seedRecognition(id: string, overrides: Partial<typeof schema.purchaseRecognitions.$inferInsert> = {}) {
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

async function seedHeader(id: string, partnerId = "P-1") {
  await db.insert(schema.paymentHeaders).values({
    id,
    partnerId,
    paymentDate: now,
    mode: "PER_TRANSACTION",
    status: "DRAFT",
    totalAmount: 11000,
    taxAmount: 1000,
    reconciledAmount: 0,
    reconciliationStatus: "UNRECONCILED",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
}

async function seedItem(id: string, paymentHeaderId: string, purchaseRecognitionId: string, sortOrder = 0) {
  await db.insert(schema.paymentHeaderItems).values({
    id,
    paymentHeaderId,
    purchaseRecognitionId,
    amount: 10000,
    taxAmount: 1000,
    sortOrder,
  });
}

async function statusOf(id: string) {
  const [rec] = await db.select().from(schema.purchaseRecognitions).where(eq(schema.purchaseRecognitions.id, id));
  return rec.paymentStatus;
}

async function countHeaders(id: string) {
  return (await db.select().from(schema.paymentHeaders).where(eq(schema.paymentHeaders.id, id))).length;
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.delete(schema.paymentDisbursements);
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.paymentHeaders);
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
  await db.insert(schema.partners).values([
    { id: "P-1", name: "取引先1", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
    { id: "P-2", name: "取引先2", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now },
  ]);
  await seedRecognition("SR-1");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
});

describe("支払CSV取込: 仕入の支払済み化と確認(BUG-153)", () => {
  it("取り込んだ仕入は支払済みになり、同じ仕入は画面の支払登録で選べない", async () => {
    await importCsv(csv(row("PM-1", "P-1", "SR-1")));
    expect(await statusOf("SR-1")).toBe("PAID");

    const screen = new PaymentCreateService(new PaymentRepository(env.DB), createTestRequestScope(env));
    await expect(
      screen.createPayment({
        partnerId: "P-1",
        mode: "PER_TRANSACTION",
        paymentDate: now.toISOString(),
        periodStart: null,
        periodEnd: null,
        title: null,
        memo: null,
        purchaseRecognitionIds: ["SR-1"],
      }),
    ).rejects.toThrow("既に支払済み(PAID)です");
    expect(await db.select().from(schema.paymentHeaders)).toHaveLength(1);
  });

  it("仕入が存在しない行は、行番号つきで報告し、1件も書かない", async () => {
    const attempt = importCsv(csv(row("PM-1", "P-1", "SR-NOPE")));
    await expect(attempt).rejects.toThrow("2行目: 仕入[SR-NOPE]が見つかりません");
    expect(await countHeaders("PM-1")).toBe(0);
    expect(await statusOf("SR-1")).toBe("UNPAID");
  });

  it("承認済みでない仕入は、行番号つきで報告し、1件も書かない", async () => {
    await seedRecognition("SR-DRAFT", { status: "DRAFT" });
    const attempt = importCsv(csv(row("PM-1", "P-1", "SR-DRAFT")));
    await expect(attempt).rejects.toThrow("2行目: 仕入[SR-DRAFT]は承認済みではないため支払対象にできません");
    expect(await countHeaders("PM-1")).toBe(0);
    expect(await statusOf("SR-1")).toBe("UNPAID");
  });

  it("支払先と取引先が違う仕入は、行番号つきで報告し、1件も書かない", async () => {
    const attempt = importCsv(csv(row("PM-1", "P-2", "SR-1")));
    await expect(attempt).rejects.toThrow("2行目: 仕入[SR-1]の取引先が指定の支払先と一致しません");
    expect(await countHeaders("PM-1")).toBe(0);
    expect(await statusOf("SR-1")).toBe("UNPAID");
  });

  it("同じ支払の中で同じ仕入が2行あると、重複として報告し、1件も書かない", async () => {
    const attempt = importCsv(csv(row("PM-1", "P-1", "SR-1"), row("PM-1", "P-1", "SR-1")));
    await expect(attempt).rejects.toThrow("3行目: 仕入[SR-1]は2行目と重複しています");
    expect(await countHeaders("PM-1")).toBe(0);
    expect(await statusOf("SR-1")).toBe("UNPAID");
  });

  it("別々の支払に同じ仕入があると、重複として報告し、1件も書かない", async () => {
    const attempt = importCsv(csv(row("PM-1", "P-1", "SR-1"), row("PM-2", "P-1", "SR-1")));
    await expect(attempt).rejects.toThrow("3行目: 仕入[SR-1]は2行目と重複しています");
    expect(await countHeaders("PM-1")).toBe(0);
    expect(await countHeaders("PM-2")).toBe(0);
    expect(await statusOf("SR-1")).toBe("UNPAID");
  });

  it.each(["UNPAID", "PAID"] as const)(
    "取り込む支払の外(%s)の支払に既に入っている仕入は、支払済みでも未払でも報告し、1件も書かない",
    async (paymentStatus) => {
      await db.update(schema.purchaseRecognitions).set({ paymentStatus }).where(eq(schema.purchaseRecognitions.id, "SR-1"));
      await seedHeader("PM-OTHER");
      await seedItem("PM-OTHER-ITEM-1", "PM-OTHER", "SR-1");

      const attempt = importCsv(csv(row("PM-1", "P-1", "SR-1")));
      await expect(attempt).rejects.toThrow("2行目: 仕入[SR-1]は支払[PM-OTHER]に既に入っているため支払対象にできません");
      expect(await countHeaders("PM-1")).toBe(0);
      expect(await statusOf("SR-1")).toBe(paymentStatus);
    },
  );

  it("誤りが複数あると、行番号つきでまとめて報告し、1件も書かない", async () => {
    await seedRecognition("SR-DRAFT", { status: "DRAFT" });
    const attempt = importCsv(
      csv(row("PM-1", "P-1", "SR-NOPE"), row("PM-1", "P-1", "SR-DRAFT"), row("PM-2", "P-2", "SR-1")),
    );
    const error = await attempt.then(
      () => null,
      (e: Error) => e,
    );
    const message = String(error?.message);
    expect(message).toContain("2行目: 仕入[SR-NOPE]が見つかりません");
    expect(message).toContain("3行目: 仕入[SR-DRAFT]は承認済みではないため支払対象にできません");
    expect(message).toContain("4行目: 仕入[SR-1]の取引先が指定の支払先と一致しません");
    expect(await countHeaders("PM-1")).toBe(0);
    expect(await countHeaders("PM-2")).toBe(0);
    expect(await statusOf("SR-1")).toBe("UNPAID");
  });

  it("同じファイルを再び取り込んでも成功し、仕入は支払済みのまま、明細も二重にならない", async () => {
    const text = csv(row("PM-1", "P-1", "SR-1"));
    await importCsv(text);
    const second = await importCsv(text);

    expect(second.success).toBe(true);
    expect(await statusOf("SR-1")).toBe("PAID");
    expect(await db.select().from(schema.paymentHeaderItems)).toHaveLength(1);
  });

  it("支払を上書きして仕入が無くなったら、その仕入は未払に戻る", async () => {
    await seedRecognition("SR-2", { paymentStatus: "PAID" });
    await seedHeader("PM-1");
    await seedItem("PM-1-ITEM-1", "PM-1", "SR-1");
    await seedItem("PM-1-ITEM-2", "PM-1", "SR-2", 1);

    await importCsv(csv(row("PM-1", "P-1", "SR-1")));

    expect(await statusOf("SR-1")).toBe("PAID");
    expect(await statusOf("SR-2")).toBe("UNPAID");
    const items = await db.select().from(schema.paymentHeaderItems).where(eq(schema.paymentHeaderItems.paymentHeaderId, "PM-1"));
    expect(items.map((i) => i.purchaseRecognitionId)).toEqual(["SR-1"]);
  });

  it("取り込む支払に既に入っている未払の仕入も、取り込むと支払済みになる", async () => {
    await seedHeader("PM-1");
    await seedItem("PM-1-ITEM-1", "PM-1", "SR-1");

    await importCsv(csv(row("PM-1", "P-1", "SR-1")));

    expect(await statusOf("SR-1")).toBe("PAID");
  });

  it("承認機能が有効な時も、取り込んだ仕入は支払済みになる(支払は下書き)", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_payment_approval_enabled: true }));

    await importCsv(csv(row("PM-1", "P-1", "SR-1")));

    const [header] = await db.select().from(schema.paymentHeaders).where(eq(schema.paymentHeaders.id, "PM-1"));
    expect(header.status).toBe("DRAFT");
    expect(await statusOf("SR-1")).toBe("PAID");
  });

  it("仕入が100件を超える取込も、全件が支払済みになる", async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `SR-B${String(i).padStart(3, "0")}`);
    for (const id of ids) {
      await seedRecognition(id);
    }
    const text = csv(...ids.map((id) => row("PM-BIG", "P-1", id)));

    const result = await importCsv(text);

    expect(result.success).toBe(true);
    // 検証の読み取りも D1 のバインド変数の上限を超えないよう、全件を読んで接頭辞で絞る
    const recs = (await db.select().from(schema.purchaseRecognitions)).filter((r) => r.id.startsWith("SR-B"));
    expect(recs).toHaveLength(120);
    expect(recs.every((r) => r.paymentStatus === "PAID")).toBe(true);
    expect(await db.select().from(schema.paymentHeaderItems)).toHaveLength(120);
  });

  it("別の操作が先に支払済みにしていた場合は、支払を作らず、確保した仕入を未払に戻して400", async () => {
    vi.spyOn(PurchaseRecognitionRepository.prototype, "claimUnpaidRecognitions").mockResolvedValue([]);

    await expect(importCsv(csv(row("PM-1", "P-1", "SR-1")))).rejects.toThrow("既に支払済みになっています");
    expect(await countHeaders("PM-1")).toBe(0);
    expect(await statusOf("SR-1")).toBe("UNPAID");
  });

  it("書き込み(commit)が失敗した場合は、確保した仕入を未払に戻し、支払は残らない", async () => {
    const scope = createTestRequestScope(env);
    const failingDb = new Proxy(scope.db, {
      get(target, prop) {
        if (prop === "batch") return () => Promise.reject(new Error("D1_ERROR: commit failed"));
        return Reflect.get(target, prop, target);
      },
    });

    await expect(importCsv(csv(row("PM-1", "P-1", "SR-1")), { ...scope, db: failingDb })).rejects.toThrow(
      "commit failed",
    );
    expect(await statusOf("SR-1")).toBe("UNPAID");
    expect(await countHeaders("PM-1")).toBe(0);
  });
});
