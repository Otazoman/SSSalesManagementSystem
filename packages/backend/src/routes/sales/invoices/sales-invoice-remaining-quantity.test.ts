import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq, count } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { Env } from "../../../types/env";
import type { AppContext } from "../../../platform/http/app-context";
import { createTestRequestScope } from "../../../platform/http/request-scope.test-helper";
import { SalesInvoiceRepository } from "./sales-invoice.repository";
import { SalesInvoiceService } from "./sales-invoice.service";
import { SalesInvoiceCsvService } from "./sales-invoice-csv.service";
import { salesInvoicesAdapter } from "../../../workflow-engine/target-adapters/sales-invoices.adapter";
import type { SalesInvoicePayload } from "./sales-invoice.schema";

// BUG-141(売上の残数量)・BUG-147(前受の受注の入金確認)のテスト。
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
  return new SalesInvoiceService(new SalesInvoiceRepository(c.env.DB), createTestRequestScope(c.env));
}

beforeEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.salesInvoiceHistoryLogs);
  await db.delete(schema.salesInvoiceAttachments);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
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

// 受注(承認済み)と、その明細の id を作る。transactionType=ADVANCE の受注は前受の取引
async function seedSalesOrder(
  id: string,
  quantity = 10,
  opts: { transactionType?: string; isPrepaid?: boolean } = {},
): Promise<string> {
  await db.insert(schema.salesOrders).values({
    id,
    partnerId: "P-1",
    orderDate: now,
    status: "APPROVED",
    totalAmount: quantity * 1000,
    taxAmount: Math.round(quantity * 100),
    transactionType: opts.transactionType ?? "NORMAL",
    isPrepaid: opts.isPrepaid ?? false,
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  });
  const itemId = `${id}-ITEM-1`;
  await db.insert(schema.salesOrderItems).values({
    id: itemId,
    salesOrderId: id,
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
  salesOrderId: string | null,
  items: ReturnType<typeof line>[],
  extra: Partial<SalesInvoicePayload> = {},
) {
  const total = items.reduce((sum, item) => sum + item.quantity * 1000, 0);
  return {
    partnerId: "P-1",
    salesOrderId,
    invoiceDate: now.toISOString(),
    totalAmount: total + Math.round(total * 0.1),
    taxAmount: Math.round(total * 0.1),
    items,
    ...extra,
  } as SalesInvoicePayload;
}

async function createDraft(body: SalesInvoicePayload): Promise<string> {
  const formData = new FormData();
  formData.append("invoiceData", JSON.stringify(body));
  const result = await withContext((c) => serviceOf(c).createInvoice(formData, body));
  return (result as { id: string }).id;
}

async function submit(id: string) {
  return withContext((c) => serviceOf(c).submitForApproval(id));
}

async function statusOf(id: string) {
  const rows = await db.select().from(schema.salesInvoices).where(eq(schema.salesInvoices.id, id));
  return rows[0]?.status ?? null;
}

async function invoiceCount() {
  const [row] = await db.select({ value: count() }).from(schema.salesInvoices);
  return row.value;
}

// 承認済みの売上を1件作る(承認機能OFFの直接確定)
async function createApproved(body: SalesInvoicePayload): Promise<string> {
  const id = await createDraft(body);
  await submit(id);
  return id;
}

// 承認の反映(adapter)を、承認確定と同じ呼び方で実行する
async function applyRegister(id: string) {
  await salesInvoicesAdapter.applyApproved({
    db,
    reqParent: { id: `REQ-${id}`, targetId: id, targetType: "sales_invoices", requestType: "REGISTER", applicantId: "user-001" },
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
      name: "売上承認フロー",
      requestType: "sales_invoices",
      minAmount: 0,
      maxAmount: 999999999,
      isActive: true,
    });
  }
  await db.insert(schema.masterApprovalRequests).values({
    id: requestId,
    targetType: "sales_invoices",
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
      header: { partnerId: "P-1", documentType: "SALE", totalAmount: 1100, taxAmount: 100 },
      items,
    }),
    createdAt: now,
    createdBy: "EMP001",
    updatedAt: now,
    updatedBy: "EMP001",
  });
}

async function applyUpdate(requestId: string, targetId: string) {
  await salesInvoicesAdapter.applyApproved({
    db,
    reqParent: { id: requestId, targetId, targetType: "sales_invoices", requestType: "UPDATE", applicantId: "user-001" },
    userId: "user-001",
    now,
    scope: createTestRequestScope(env),
  });
}

describe("BUG-141: 売上の残数量 登録・更新(同じ受注明細の行は合算する)", () => {
  it("同じ受注明細を2行に分けて合計が残数量を超えると400、合計が残数量以内なら登録できる", async () => {
    const itemId = await seedSalesOrder("SO-A1", 10);

    const over = bodyOf("SO-A1", [line(itemId, 6), line(itemId, 6)]);
    await expect(
      withContext((c) => serviceOf(c).createInvoice(new FormData(), over)),
    ).rejects.toThrow(/残数量\(10、基準: 受注数量\)を超えています\(指定数量: 12、超過: 2\)/);
    expect(await invoiceCount()).toBe(0);

    const within = bodyOf("SO-A1", [line(itemId, 6), line(itemId, 4)]);
    const result = await withContext((c) => serviceOf(c).createInvoice(new FormData(), within));
    expect(result.success).toBe(true);
    expect(await invoiceCount()).toBe(1);
  });

  it("承認機能OFFで承認済みの売上を再保存しても、自分自身の数量で失敗しない", async () => {
    const itemId = await seedSalesOrder("SO-A2", 10);
    const id = await createApproved(bodyOf("SO-A2", [line(itemId, 10)]));
    expect(await statusOf(id)).toBe("APPROVED");

    const resave = bodyOf("SO-A2", [line(itemId, 10)], { status: "APPROVED" } as Partial<SalesInvoicePayload>);
    const formData = new FormData();
    formData.append("invoiceData", JSON.stringify(resave));
    const result = await withContext((c) => serviceOf(c).updateInvoice(id, formData, resave));
    expect(result.success).toBe(true);
    expect(await statusOf(id)).toBe("APPROVED");
  });

  it("承認済みの売上の数量を残数量より増やして再保存すると400", async () => {
    const itemId = await seedSalesOrder("SO-A3", 10);
    const id = await createApproved(bodyOf("SO-A3", [line(itemId, 6)]));
    await createApproved(bodyOf("SO-A3", [line(itemId, 4)]));

    const bigger = bodyOf("SO-A3", [line(itemId, 7)]);
    const formData = new FormData();
    formData.append("invoiceData", JSON.stringify(bigger));
    await expect(withContext((c) => serviceOf(c).updateInvoice(id, formData, bigger))).rejects.toThrow(/残数量/);
  });

  it("返品(RETURN)は残数量を見ず、受注数量を超える数量でも登録できる", async () => {
    const itemId = await seedSalesOrder("SO-A4", 10);
    const sale = await createApproved(bodyOf("SO-A4", [line(itemId, 10)]));
    const returnBody = bodyOf("SO-A4", [line(itemId, 20)], {
      documentType: "RETURN",
      originalInvoiceId: sale,
    } as Partial<SalesInvoicePayload>);
    const result = await withContext((c) => serviceOf(c).createInvoice(new FormData(), returnBody));
    expect(result.success).toBe(true);
  });
});

describe("BUG-141: 売上の残数量 承認確定(承認機能OFFの直接確定・承認の反映)", () => {
  it("直接確定: 10の受注に10の下書きを2件確定すると、2件目は承認できず下書きのまま", async () => {
    const itemId = await seedSalesOrder("SO-B1", 10);
    const first = await createDraft(bodyOf("SO-B1", [line(itemId, 10)]));
    const second = await createDraft(bodyOf("SO-B1", [line(itemId, 10)]));

    await submit(first);
    expect(await statusOf(first)).toBe("APPROVED");

    await expect(submit(second)).rejects.toThrow(/承認できません.*残数量/);
    expect(await statusOf(second)).toBe("DRAFT");
  });

  it("承認の反映(adapter REGISTER): 残数量を超える承認は失敗し、状態は承認申請中のまま", async () => {
    const itemId = await seedSalesOrder("SO-B2", 10);
    const first = await createDraft(bodyOf("SO-B2", [line(itemId, 10)]));
    const second = await createDraft(bodyOf("SO-B2", [line(itemId, 10)]));
    await submit(first);
    await db.update(schema.salesInvoices).set({ status: "PENDING_APPROVAL" }).where(eq(schema.salesInvoices.id, second));

    await expect(applyRegister(second)).rejects.toThrow(/承認できません.*超過: 10/);
    expect(await statusOf(second)).toBe("PENDING_APPROVAL");
    expect(await statusOf(first)).toBe("APPROVED");
  });

  it("承認の反映(adapter REGISTER): 残数量の内なら承認される", async () => {
    const itemId = await seedSalesOrder("SO-B3", 10);
    const first = await createDraft(bodyOf("SO-B3", [line(itemId, 6)]));
    const second = await createDraft(bodyOf("SO-B3", [line(itemId, 4)]));
    await submit(first);
    await db.update(schema.salesInvoices).set({ status: "PENDING_APPROVAL" }).where(eq(schema.salesInvoices.id, second));

    await applyRegister(second);
    expect(await statusOf(second)).toBe("APPROVED");
  });

  it("承認の反映(adapter UPDATE): 変更申請の内容で残数量を超えると失敗し、内容は変わらない。超えなければ反映される", async () => {
    const itemId = await seedSalesOrder("SO-B4", 10);
    const target = await createApproved(bodyOf("SO-B4", [line(itemId, 6)]));
    await createApproved(bodyOf("SO-B4", [line(itemId, 4)]));

    // 自分自身の承認済みの6は数えない。7にすると、他の4と合わせて11で超える
    await seedUpdateRequest("REQ-UPD-OVER", target, [line(itemId, 7)]);
    await expect(applyUpdate("REQ-UPD-OVER", target)).rejects.toThrow(/承認できません.*超過: 1/);
    const rowsAfterFail = await db
      .select()
      .from(schema.salesInvoiceItems)
      .where(eq(schema.salesInvoiceItems.salesInvoiceId, target));
    expect(rowsAfterFail[0].quantity).toBe(6);

    // 変更なし(6のまま)の変更申請は通る
    await seedUpdateRequest("REQ-UPD-SAME", target, [line(itemId, 6)]);
    await applyUpdate("REQ-UPD-SAME", target);
    expect(await statusOf(target)).toBe("APPROVED");
  });

  it("返品(RETURN)の承認は残数量を見ない", async () => {
    const itemId = await seedSalesOrder("SO-B5", 10);
    const sale = await createApproved(bodyOf("SO-B5", [line(itemId, 10)]));
    const returnId = await createDraft(
      bodyOf("SO-B5", [line(itemId, 20)], { documentType: "RETURN", originalInvoiceId: sale } as Partial<SalesInvoicePayload>),
    );
    await submit(returnId);
    expect(await statusOf(returnId)).toBe("APPROVED");
  });
});

describe("BUG-141: 売上の残数量 CSV取込", () => {
  const header =
    "id,title,partnerId,salesOrderId,invoiceDate,status,documentType,originalInvoiceId,totalAmount,taxAmount,itemId,itemName,sourceOrderItemId,quantity,unitPrice,taxCategoryCode";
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
      o.order ?? "SO-C1",
      "2026-12-01",
      o.status ?? "APPROVED",
      o.type ?? "SALE",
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
      new SalesInvoiceCsvService(new SalesInvoiceRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(
        new File([[header, ...rows].join("\n")], "import.csv", { type: "text/csv" }),
      ),
    );

  it("1つの売上の中で、同じ受注明細の行の合計が残数量を超えると400。何も書き込まない", async () => {
    const itemId = await seedSalesOrder("SO-C1", 10);
    await expect(
      importCsv([row({ id: "SI-C1", lineItem: itemId, qty: 6 }), row({ id: "SI-C1", lineItem: itemId, qty: 6 })]),
    ).rejects.toThrow(/CSVの売上\[SI-C1\]: .*指定数量: 12/);
    expect(await invoiceCount()).toBe(0);
  });

  it("承認される売上どうしの合計が残数量を超えると、関係する売上番号つきで400。何も書き込まない", async () => {
    const itemId = await seedSalesOrder("SO-C2", 10);
    await expect(
      importCsv([
        row({ id: "SI-C2", order: "SO-C2", lineItem: itemId, qty: 8 }),
        row({ id: "SI-C3", order: "SO-C2", lineItem: itemId, qty: 8 }),
      ]),
    ).rejects.toThrow(/CSVの売上\[SI-C2, SI-C3\]: .*承認される売上の合計\(指定数量: 16\)/);
    expect(await invoiceCount()).toBe(0);
  });

  it("承認されない(下書き)売上の合計は、承認される売上の合計には数えない", async () => {
    const itemId = await seedSalesOrder("SO-C3", 10);
    const result = await importCsv([
      row({ id: "SI-C4", order: "SO-C3", lineItem: itemId, qty: 8, status: "DRAFT" }),
      row({ id: "SI-C5", order: "SO-C3", lineItem: itemId, qty: 8, status: "DRAFT" }),
    ]);
    expect(result.success).toBe(true);
    expect(await invoiceCount()).toBe(2);
  });

  it("既存の承認済みの売上を同じ売上番号で上書きする取込は、その売上の数量を数えずに通る", async () => {
    const itemId = await seedSalesOrder("SO-C4", 10);
    await createApproved(bodyOf("SO-C4", [line(itemId, 10)]));
    const existing = (await db.select().from(schema.salesInvoices))[0].id;

    const result = await importCsv([
      row({ id: existing, order: "SO-C4", lineItem: itemId, qty: 10, status: "APPROVED" }),
    ]);
    expect(result.success).toBe(true);
    expect(await invoiceCount()).toBe(1);
  });

  it("この取込で承認される返品は承認済みの合計から引かれ、そのぶん数量が空く", async () => {
    const itemId = await seedSalesOrder("SO-C5", 10);
    const result = await importCsv([
      row({ id: "SI-C6", order: "SO-C5", lineItem: itemId, qty: 8 }),
      row({ id: "SI-C7", order: "SO-C5", lineItem: itemId, qty: 8 }),
      row({ id: "SI-C8", order: "SO-C5", lineItem: itemId, qty: 6, type: "RETURN", original: "SI-C6" }),
    ]);
    expect(result.success).toBe(true);
    expect(await invoiceCount()).toBe(3);
  });

  it("残数量の内の売上は、下書きでも承認されても通る(受注数量内)", async () => {
    const itemId = await seedSalesOrder("SO-C6", 10);
    const result = await importCsv([row({ id: "SI-C9", order: "SO-C6", lineItem: itemId, qty: 10 })]);
    expect(result.success).toBe(true);
  });
});

describe("BUG-147: 前受の受注の入金が済んでいなければ、明細が参照する受注からも売上を作れない", () => {
  it("登録: 受注の指定なし・明細が未入金の前受の受注を参照すると400、入金が済んでいれば通る", async () => {
    const unsettledItem = await seedSalesOrder("SO-D1", 10, { transactionType: "ADVANCE", isPrepaid: false });
    const body = bodyOf(null, [line(unsettledItem, 3)]);
    await expect(withContext((c) => serviceOf(c).createInvoice(new FormData(), body))).rejects.toThrow(
      /受注\[SO-D1\]は前受の取引で、まだ入金が済んでいないため売上を登録できません/,
    );

    const settledItem = await seedSalesOrder("SO-D2", 10, { transactionType: "ADVANCE", isPrepaid: true });
    const ok = bodyOf(null, [line(settledItem, 3)]);
    const result = await withContext((c) => serviceOf(c).createInvoice(new FormData(), ok));
    expect(result.success).toBe(true);
  });

  it("更新: 明細を未入金の前受の受注に付け替えると400", async () => {
    const normalItem = await seedSalesOrder("SO-D3", 10);
    const id = await createDraft(bodyOf(null, [line(normalItem, 3)]));
    const unsettledItem = await seedSalesOrder("SO-D4", 10, { transactionType: "ADVANCE", isPrepaid: false });

    const body = bodyOf(null, [line(unsettledItem, 3)]);
    const formData = new FormData();
    formData.append("invoiceData", JSON.stringify(body));
    await expect(withContext((c) => serviceOf(c).updateInvoice(id, formData, body))).rejects.toThrow(
      /受注\[SO-D4\]は前受の取引で/,
    );
  });

  it("CSV: 明細が未入金の前受の受注を参照すると400で何も書き込まず、入金済みなら取り込める", async () => {
    const header =
      "id,partnerId,salesOrderId,invoiceDate,status,documentType,totalAmount,taxAmount,itemId,itemName,sourceOrderItemId,quantity,unitPrice,taxCategoryCode";
    const csvOf = (rows: string[]) =>
      withContext((c) =>
        new SalesInvoiceCsvService(new SalesInvoiceRepository(c.env.DB), createTestRequestScope(c.env)).bulkImportCsv(
          new File([[header, ...rows].join("\n")], "import.csv", { type: "text/csv" }),
        ),
      );
    const rowOf = (id: string, lineItem: string) =>
      `${id},P-1,,2026-12-01,DRAFT,SALE,0,0,ITEM-1,品目A,${lineItem},2,1000,TAX_10`;

    const unsettledItem = await seedSalesOrder("SO-D5", 10, { transactionType: "ADVANCE", isPrepaid: false });
    await expect(csvOf([rowOf("SI-D5", unsettledItem)])).rejects.toThrow(/受注\[SO-D5\]は前受の取引で/);
    expect(await invoiceCount()).toBe(0);

    const settledItem = await seedSalesOrder("SO-D6", 10, { transactionType: "ADVANCE", isPrepaid: true });
    const result = await csvOf([rowOf("SI-D6", settledItem)]);
    expect(result.success).toBe(true);
    expect(await invoiceCount()).toBe(1);
  });
});
