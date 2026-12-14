import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq, count } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { Env } from "../../../types/env";
import type { AppContext } from "../../../platform/http/app-context";
import { createTestRequestScope } from "../../../platform/http/request-scope.test-helper";
import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { PurchaseRecognitionService } from "./purchase-recognition.service";
import { PurchaseRecognitionCsvService } from "./purchase-recognition-csv.service";
import { purchaseRecognitionsAdapter } from "../../../workflow-engine/target-adapters/purchase-recognitions.adapter";
import type { PurchaseRecognitionPayload } from "./purchase-recognition.schema";

// BUG-141(仕入の残数量)・BUG-147(前払の発注の支払確認)のテスト(purchase-recognition-remaining-quantity.test.ts と対称)。
// 登録・更新・承認機能OFFの直接確定・承認の反映(adapter)・CSV取込で、同じ残数量の判定になることを確かめる

vi.mock("../../../workflow-engine/notifier", () => ({
  sendWorkflowMail: vi.fn(async () => {}),
  notifyApprovalRequestSubmitted: vi.fn(async () => {}),
}));

const db = drizzle(env.DB, { schema });
const now = new Date();

async function withContext<T>(fn: (c: AppContext) => Promise<T>): Promise<T> {
  const app = new Hono<{ Bindings: Env }>();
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

function serviceOf(c: AppContext) {
  return new PurchaseRecognitionService(new PurchaseRecognitionRepository(c.env.DB), createTestRequestScope(c.env));
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.purchaseRecognitionHistoryLogs);
  await db.delete(schema.purchaseRecognitionAttachments);
  await db.delete(schema.purchaseRecognitionReceipts);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await db.delete(schema.units);
  await db.delete(schema.taxCategories);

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
    name: "取引先1",
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  await db.insert(schema.units).values({
    code: "EA",
    name: "個",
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

// 発注(承認済み)と、その明細の id を作る。transactionType=ADVANCE の発注は前払の取引
async function seedOrder(
  id: string,
  quantity = 10,
  opts: { transactionType?: string; isPaid?: boolean } = {},
): Promise<string> {
  await db.insert(schema.orders).values({
    id,
    partnerId: "P-1",
    orderDate: now,
    status: "APPROVED",
    totalAmount: quantity * 1000,
    taxAmount: Math.round(quantity * 100),
    transactionType: opts.transactionType ?? "NORMAL",
    isPaid: opts.isPaid ?? false,
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  const itemId = `${id}-ITEM-1`;
  await db.insert(schema.orderItems).values({
    id: itemId,
    orderId: id,
    itemId: "ITEM-1",
    itemName: "品目A",
    quantity,
    unitPrice: 1000,
    amount: quantity * 1000,
    taxCategoryCode: "TAX_10",
    sortOrder: 0,
  });
  return itemId;
}

const line = (orderItemId: string, quantity: number) => ({
  itemId: "ITEM-1",
  itemName: "品目A",
  sourceOrderItemId: orderItemId,
  quantity,
  unitPrice: 1000,
  taxCategoryCode: "TAX_10",
});

function bodyOf(
  orderId: string | null,
  items: ReturnType<typeof line>[],
  extra: Partial<PurchaseRecognitionPayload> = {},
) {
  const total = items.reduce((sum, item) => sum + item.quantity * 1000, 0);
  return {
    partnerId: "P-1",
    orderId,
    recognitionDate: now.toISOString(),
    totalAmount: total + Math.round(total * 0.1),
    taxAmount: Math.round(total * 0.1),
    items,
    ...extra,
  } as PurchaseRecognitionPayload;
}

async function createDraft(body: PurchaseRecognitionPayload): Promise<string> {
  const formData = new FormData();
  formData.append("recognitionData", JSON.stringify(body));
  const result = await withContext((c) => serviceOf(c).createRecognition(formData, body));
  return (result as { id: string }).id;
}

async function submit(id: string) {
  return withContext((c) => serviceOf(c).submitForApproval(id));
}

async function statusOf(id: string) {
  const rows = await db.select().from(schema.purchaseRecognitions).where(eq(schema.purchaseRecognitions.id, id));
  return rows[0]?.status ?? null;
}

async function recognitionCount() {
  const [row] = await db.select({ value: count() }).from(schema.purchaseRecognitions);
  return row.value;
}

// 承認済みの仕入を1件作る(承認機能OFFの直接確定)
async function createApproved(body: PurchaseRecognitionPayload): Promise<string> {
  const id = await createDraft(body);
  await submit(id);
  return id;
}

// 承認の反映(adapter)を、承認確定と同じ呼び方で実行する
async function applyRegister(id: string) {
  await purchaseRecognitionsAdapter.applyApproved({
    db,
    reqParent: { id: `REQ-${id}`, targetId: id, targetType: "purchase_recognitions", requestType: "REGISTER", applicantId: "user-001" },
    userId: "user-001",
    now,
    scope: createTestRequestScope(env),
  });
}

async function seedUpdateRequest(requestId: string, targetId: string, items: ReturnType<typeof line>[]) {
  const existingFlow = await db.select().from(schema.approvalFlows).where(eq(schema.approvalFlows.id, "FLOW-1"));
  if (existingFlow.length === 0) {
    await db.insert(schema.approvalFlows).values({
      id: "FLOW-1",
      name: "仕入承認フロー",
      requestType: "purchase_recognitions",
      minAmount: 0,
      maxAmount: 999999999,
      isActive: true,
    });
  }
  await db.insert(schema.masterApprovalRequests).values({
    id: requestId,
    targetType: "purchase_recognitions",
    targetId,
    requestType: "UPDATE",
    status: "PENDING",
    flowId: "FLOW-1",
    applicantId: "user-001",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.masterApprovalContexts).values({
    id: `CTX-${requestId}`,
    requestId,
    generalMemo: JSON.stringify({
      header: { partnerId: "P-1", documentType: "PURCHASE", totalAmount: 1100, taxAmount: 100 },
      items,
    }),
    createdAt: now,
    createdBy: "EMP001",
    updatedAt: now,
    updatedBy: "EMP001",
  });
}

async function applyUpdate(requestId: string, targetId: string) {
  await purchaseRecognitionsAdapter.applyApproved({
    db,
    reqParent: { id: requestId, targetId, targetType: "purchase_recognitions", requestType: "UPDATE", applicantId: "user-001" },
    userId: "user-001",
    now,
    scope: createTestRequestScope(env),
  });
}

describe("BUG-141: 仕入の残数量 登録・更新(同じ発注明細の行は合算する)", () => {
  it("同じ発注明細を2行に分けて合計が残数量を超えると400、合計が残数量以内なら登録できる", async () => {
    const itemId = await seedOrder("PO-A1", 10);

    const over = bodyOf("PO-A1", [line(itemId, 6), line(itemId, 6)]);
    await expect(
      withContext((c) => serviceOf(c).createRecognition(new FormData(), over)),
    ).rejects.toThrow(/残数量\(10、基準: 発注数量\)を超えています\(指定数量: 12、超過: 2\)/);
    expect(await recognitionCount()).toBe(0);

    const within = bodyOf("PO-A1", [line(itemId, 6), line(itemId, 4)]);
    const result = await withContext((c) => serviceOf(c).createRecognition(new FormData(), within));
    expect(result.success).toBe(true);
    expect(await recognitionCount()).toBe(1);
  });

  it("承認機能OFFで承認済みの仕入を再保存しても、自分自身の数量で失敗しない", async () => {
    const itemId = await seedOrder("PO-A2", 10);
    const id = await createApproved(bodyOf("PO-A2", [line(itemId, 10)]));
    expect(await statusOf(id)).toBe("APPROVED");

    const resave = bodyOf("PO-A2", [line(itemId, 10)], { status: "APPROVED" } as Partial<PurchaseRecognitionPayload>);
    const formData = new FormData();
    formData.append("recognitionData", JSON.stringify(resave));
    const result = await withContext((c) => serviceOf(c).updateRecognition(id, formData, resave));
    expect(result.success).toBe(true);
    expect(await statusOf(id)).toBe("APPROVED");
  });

  it("承認済みの仕入の数量を残数量より増やして再保存すると400", async () => {
    const itemId = await seedOrder("PO-A3", 10);
    const id = await createApproved(bodyOf("PO-A3", [line(itemId, 6)]));
    await createApproved(bodyOf("PO-A3", [line(itemId, 4)]));

    const bigger = bodyOf("PO-A3", [line(itemId, 7)]);
    const formData = new FormData();
    formData.append("recognitionData", JSON.stringify(bigger));
    await expect(withContext((c) => serviceOf(c).updateRecognition(id, formData, bigger))).rejects.toThrow(/残数量/);
  });

  it("返品(RETURN)は残数量を見ず、発注数量を超える数量でも登録できる", async () => {
    const itemId = await seedOrder("PO-A4", 10);
    const sale = await createApproved(bodyOf("PO-A4", [line(itemId, 10)]));
    const returnBody = bodyOf("PO-A4", [line(itemId, 20)], {
      documentType: "RETURN",
      originalRecognitionId: sale,
    } as Partial<PurchaseRecognitionPayload>);
    const result = await withContext((c) => serviceOf(c).createRecognition(new FormData(), returnBody));
    expect(result.success).toBe(true);
  });
});

describe("BUG-141: 仕入の残数量 承認確定(承認機能OFFの直接確定・承認の反映)", () => {
  it("直接確定: 10の発注に10の下書きを2件確定すると、2件目は承認できず下書きのまま", async () => {
    const itemId = await seedOrder("PO-B1", 10);
    const first = await createDraft(bodyOf("PO-B1", [line(itemId, 10)]));
    const second = await createDraft(bodyOf("PO-B1", [line(itemId, 10)]));

    await submit(first);
    expect(await statusOf(first)).toBe("APPROVED");

    await expect(submit(second)).rejects.toThrow(/承認できません.*残数量/);
    expect(await statusOf(second)).toBe("DRAFT");
  });

  it("承認の反映(adapter REGISTER): 残数量を超える承認は失敗し、状態は承認申請中のまま", async () => {
    const itemId = await seedOrder("PO-B2", 10);
    const first = await createDraft(bodyOf("PO-B2", [line(itemId, 10)]));
    const second = await createDraft(bodyOf("PO-B2", [line(itemId, 10)]));
    await submit(first);
    await db.update(schema.purchaseRecognitions).set({ status: "PENDING_APPROVAL" }).where(eq(schema.purchaseRecognitions.id, second));

    await expect(applyRegister(second)).rejects.toThrow(/承認できません.*超過: 10/);
    expect(await statusOf(second)).toBe("PENDING_APPROVAL");
    expect(await statusOf(first)).toBe("APPROVED");
  });

  it("承認の反映(adapter REGISTER): 残数量の内なら承認される", async () => {
    const itemId = await seedOrder("PO-B3", 10);
    const first = await createDraft(bodyOf("PO-B3", [line(itemId, 6)]));
    const second = await createDraft(bodyOf("PO-B3", [line(itemId, 4)]));
    await submit(first);
    await db.update(schema.purchaseRecognitions).set({ status: "PENDING_APPROVAL" }).where(eq(schema.purchaseRecognitions.id, second));

    await applyRegister(second);
    expect(await statusOf(second)).toBe("APPROVED");
  });

  it("承認の反映(adapter UPDATE): 変更申請の内容で残数量を超えると失敗し、内容は変わらない。超えなければ反映される", async () => {
    const itemId = await seedOrder("PO-B4", 10);
    const target = await createApproved(bodyOf("PO-B4", [line(itemId, 6)]));
    await createApproved(bodyOf("PO-B4", [line(itemId, 4)]));

    // 自分自身の承認済みの6は数えない。7にすると、他の4と合わせて11で超える
    await seedUpdateRequest("REQ-UPD-OVER", target, [line(itemId, 7)]);
    await expect(applyUpdate("REQ-UPD-OVER", target)).rejects.toThrow(/承認できません.*超過: 1/);
    const rowsAfterFail = await db
      .select()
      .from(schema.purchaseRecognitionItems)
      .where(eq(schema.purchaseRecognitionItems.purchaseRecognitionId, target));
    expect(rowsAfterFail[0].quantity).toBe(6);

    // 変更なし(6のまま)の変更申請は通る
    await seedUpdateRequest("REQ-UPD-SAME", target, [line(itemId, 6)]);
    await applyUpdate("REQ-UPD-SAME", target);
    expect(await statusOf(target)).toBe("APPROVED");
  });

  it("返品(RETURN)の承認は残数量を見ない", async () => {
    const itemId = await seedOrder("PO-B5", 10);
    const sale = await createApproved(bodyOf("PO-B5", [line(itemId, 10)]));
    const returnId = await createDraft(
      bodyOf("PO-B5", [line(itemId, 20)], { documentType: "RETURN", originalRecognitionId: sale } as Partial<PurchaseRecognitionPayload>),
    );
    await submit(returnId);
    expect(await statusOf(returnId)).toBe("APPROVED");
  });
});

describe("BUG-141: 仕入の残数量 CSV取込", () => {
  const header =
    "id,title,partnerId,orderId,recognitionDate,status,documentType,originalRecognitionId,totalAmount,taxAmount,itemId,itemName,sourceOrderItemId,quantity,unitPrice,taxCategoryCode";
  const row = (o: {
    id: string;
    order?: string;
    status?: string;
    type?: string;
    original?: string;
    lineItem?: string;
    qty?: number;
  }) =>
    [
      o.id,
      "",
      "P-1",
      o.order ?? "PO-C1",
      "2026-12-01",
      o.status ?? "APPROVED",
      o.type ?? "PURCHASE",
      o.original ?? "",
      "0",
      "0",
      "ITEM-1",
      "品目A",
      o.lineItem ?? "",
      String(o.qty ?? 1),
      "1000",
      "TAX_10",
    ].join(",");
  const importCsv = (rows: string[]) =>
    withContext((c) =>
      new PurchaseRecognitionCsvService(new PurchaseRecognitionRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(
        new File([[header, ...rows].join("\n")], "import.csv", { type: "text/csv" }),
      ),
    );

  it("1つの仕入の中で、同じ発注明細の行の合計が残数量を超えると400。何も書き込まない", async () => {
    const itemId = await seedOrder("PO-C1", 10);
    await expect(
      importCsv([row({ id: "PR-C1", lineItem: itemId, qty: 6 }), row({ id: "PR-C1", lineItem: itemId, qty: 6 })]),
    ).rejects.toThrow(/CSVの仕入\[PR-C1\]: .*指定数量: 12/);
    expect(await recognitionCount()).toBe(0);
  });

  it("承認される仕入どうしの合計が残数量を超えると、関係する仕入番号つきで400。何も書き込まない", async () => {
    const itemId = await seedOrder("PO-C2", 10);
    await expect(
      importCsv([
        row({ id: "PR-C2", order: "PO-C2", lineItem: itemId, qty: 8 }),
        row({ id: "PR-C3", order: "PO-C2", lineItem: itemId, qty: 8 }),
      ]),
    ).rejects.toThrow(/CSVの仕入\[PR-C2, PR-C3\]: .*承認される仕入の合計\(指定数量: 16\)/);
    expect(await recognitionCount()).toBe(0);
  });

  it("承認されない(下書き)仕入の合計は、承認される仕入の合計には数えない", async () => {
    const itemId = await seedOrder("PO-C3", 10);
    const result = await importCsv([
      row({ id: "PR-C4", order: "PO-C3", lineItem: itemId, qty: 8, status: "DRAFT" }),
      row({ id: "PR-C5", order: "PO-C3", lineItem: itemId, qty: 8, status: "DRAFT" }),
    ]);
    expect(result.success).toBe(true);
    expect(await recognitionCount()).toBe(2);
  });

  it("既存の承認済みの仕入を同じ仕入番号で上書きする取込は、その仕入の数量を数えずに通る", async () => {
    const itemId = await seedOrder("PO-C4", 10);
    await createApproved(bodyOf("PO-C4", [line(itemId, 10)]));
    const existing = (await db.select().from(schema.purchaseRecognitions))[0].id;

    const result = await importCsv([
      row({ id: existing, order: "PO-C4", lineItem: itemId, qty: 10, status: "APPROVED" }),
    ]);
    expect(result.success).toBe(true);
    expect(await recognitionCount()).toBe(1);
  });

  it("この取込で承認される返品は承認済みの合計から引かれ、そのぶん数量が空く", async () => {
    const itemId = await seedOrder("PO-C5", 10);
    const result = await importCsv([
      row({ id: "PR-C6", order: "PO-C5", lineItem: itemId, qty: 8 }),
      row({ id: "PR-C7", order: "PO-C5", lineItem: itemId, qty: 8 }),
      row({ id: "PR-C8", order: "PO-C5", lineItem: itemId, qty: 6, type: "RETURN", original: "PR-C6" }),
    ]);
    expect(result.success).toBe(true);
    expect(await recognitionCount()).toBe(3);
  });

  it("残数量の内の仕入は、下書きでも承認されても通る(発注数量内)", async () => {
    const itemId = await seedOrder("PO-C6", 10);
    const result = await importCsv([row({ id: "PR-C9", order: "PO-C6", lineItem: itemId, qty: 10 })]);
    expect(result.success).toBe(true);
  });
});

describe("BUG-147: 前払の発注の支払が済んでいなければ、明細が参照する発注からも仕入を作れない", () => {
  it("登録: 発注の指定なし・明細が未支払の前払の発注を参照すると400、支払が済んでいれば通る", async () => {
    const unsettledItem = await seedOrder("PO-D1", 10, { transactionType: "ADVANCE", isPaid: false });
    const body = bodyOf(null, [line(unsettledItem, 3)]);
    await expect(withContext((c) => serviceOf(c).createRecognition(new FormData(), body))).rejects.toThrow(
      /発注\[PO-D1\]は前払の取引で、まだ支払が済んでいないため仕入を登録できません/,
    );

    const settledItem = await seedOrder("PO-D2", 10, { transactionType: "ADVANCE", isPaid: true });
    const ok = bodyOf(null, [line(settledItem, 3)]);
    const result = await withContext((c) => serviceOf(c).createRecognition(new FormData(), ok));
    expect(result.success).toBe(true);
  });

  it("更新: 明細を未支払の前払の発注に付け替えると400", async () => {
    const normalItem = await seedOrder("PO-D3", 10);
    const id = await createDraft(bodyOf(null, [line(normalItem, 3)]));
    const unsettledItem = await seedOrder("PO-D4", 10, { transactionType: "ADVANCE", isPaid: false });

    const body = bodyOf(null, [line(unsettledItem, 3)]);
    const formData = new FormData();
    formData.append("recognitionData", JSON.stringify(body));
    await expect(withContext((c) => serviceOf(c).updateRecognition(id, formData, body))).rejects.toThrow(
      /発注\[PO-D4\]は前払の取引で/,
    );
  });

  it("CSV: 明細が未支払の前払の発注を参照すると400で何も書き込まず、支払済みなら取り込める", async () => {
    const header =
      "id,partnerId,orderId,recognitionDate,status,documentType,totalAmount,taxAmount,itemId,itemName,sourceOrderItemId,quantity,unitPrice,taxCategoryCode";
    const csvOf = (rows: string[]) =>
      withContext((c) =>
        new PurchaseRecognitionCsvService(new PurchaseRecognitionRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(
          new File([[header, ...rows].join("\n")], "import.csv", { type: "text/csv" }),
        ),
      );
    const rowOf = (id: string, lineItem: string) =>
      `${id},P-1,,2026-12-01,DRAFT,PURCHASE,0,0,ITEM-1,品目A,${lineItem},2,1000,TAX_10`;

    const unsettledItem = await seedOrder("PO-D5", 10, { transactionType: "ADVANCE", isPaid: false });
    await expect(csvOf([rowOf("PR-D5", unsettledItem)])).rejects.toThrow(/発注\[PO-D5\]は前払の取引で/);
    expect(await recognitionCount()).toBe(0);

    const settledItem = await seedOrder("PO-D6", 10, { transactionType: "ADVANCE", isPaid: true });
    const result = await csvOf([rowOf("PR-D6", settledItem)]);
    expect(result.success).toBe(true);
    expect(await recognitionCount()).toBe(1);
  });
});
