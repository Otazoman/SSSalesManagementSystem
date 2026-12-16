import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema";
import {
  asUserWithScreenPermissions,
  SALES_SCREEN_RESOURCES,
  PURCHASE_SCREEN_RESOURCES,
  INVENTORY_SCREEN_RESOURCES,
} from "../../test/support/screen-permission";
import { quotesRouter } from "./sales/quotes/index";
import { salesOrdersRouter } from "./sales/orders/index";
import { salesInvoicesRouter } from "./sales/invoices/index";
import { billingRouter } from "./sales/billing/index";
import { purchaseOrdersRouter } from "./purchase/orders/index";
import { paymentRouter } from "./purchase/payment/index";
import { shipmentInstructionsRouter } from "./inventory/shipment-instructions/index";
import { receiptInstructionsRouter } from "./inventory/receipt-instructions/index";
import { stockShipmentsRouter } from "./inventory/shipments/index";
import { stockReceiptsRouter } from "./inventory/receipts/index";
import { workflowTasksRouter } from "./workflow/workflow-tasks/index";
import { BULK_SELECT_MAX, bulkSelectTooManyMessage } from "shared/validation/bulk-select";

// PERF-12: 一覧の「条件に合う全件を選択」(GET <一覧のパス>/select-all)。
// 一覧と同じ検索条件で同じ伝票を返すこと、項目の形が一覧と同じこと、上限(1,000 件)を超えたら 400 になること、
// 権限(参照は一覧と同じ扱い)、/:id に取り込まれないことを、11 の一覧 API で確かめる。

const db = drizzle(env.DB, { schema });
const now = new Date("2026-06-01T00:00:00+09:00");
const audit = { createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now };
const pad = (i: number) => String(i).padStart(2, "0");

type Doc = { id: string; status: string; date: Date; other: string | null };

// 5 件。3 件目だけ DRAFT(状態で絞る確認用)
const docsOf = (prefix: string): Doc[] =>
  Array.from({ length: 5 }, (_, k) => {
    const i = k + 1;
    return {
      id: `${prefix}${pad(i)}`,
      status: i === 3 ? "DRAFT" : "APPROVED",
      date: new Date(Date.UTC(2026, 5, 1) + k * 86400000),
      other: i % 2 === 0 ? `SRC-${pad(i)}` : null,
    };
  });

type Api = { request(input: string, init?: RequestInit, e?: unknown, ctx?: ExecutionContext): Promise<Response> };

type Entity = {
  name: string;
  /** 一覧と同じ権限の宣言をした router(画面の権限を持つ利用者として呼ぶ) */
  api: Api;
  /** 権限を持たない利用者として呼ぶ router */
  noPermissionApi: Api;
  prefix: string;
  insert: (d: Doc) => Promise<void>;
};

async function clearAll() {
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.billingItems);
  await db.delete(schema.billingHeaders);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.itemReceiptInstructions);
  await db.delete(schema.itemShipmentHeaders);
  await db.delete(schema.itemShipmentInstructions);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrders);
  await db.delete(schema.quotes);
  await db.delete(schema.orders);
  await db.delete(schema.partners);
}

async function seedCommon() {
  await db.insert(schema.partners).values({ id: "P-1", name: "取引先A", creditLimit: 0, ...audit });
}

const entities: Entity[] = [
  {
    name: "見積(quotes)",
    api: asUserWithScreenPermissions(quotesRouter, SALES_SCREEN_RESOURCES),
    noPermissionApi: asUserWithScreenPermissions(quotesRouter, []),
    prefix: "Q-",
    insert: async (d) => {
      await db.insert(schema.quotes).values({ id: d.id, title: `見積 ${d.id}`, partnerId: "P-1", quoteDate: d.date, status: d.status, totalAmount: 1000, taxAmount: 100, ...audit });
    },
  },
  {
    name: "受注(sales-orders)",
    api: asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES),
    noPermissionApi: asUserWithScreenPermissions(salesOrdersRouter, []),
    prefix: "SO-",
    insert: async (d) => {
      await db.insert(schema.salesOrders).values({ id: d.id, title: `受注 ${d.id}`, partnerId: "P-1", orderDate: d.date, status: d.status, totalAmount: 1000, taxAmount: 100, ...audit });
    },
  },
  {
    name: "売上(sales-invoices)",
    api: asUserWithScreenPermissions(salesInvoicesRouter, SALES_SCREEN_RESOURCES),
    noPermissionApi: asUserWithScreenPermissions(salesInvoicesRouter, []),
    prefix: "SI-",
    insert: async (d) => {
      await db.insert(schema.salesInvoices).values({ id: d.id, title: `売上 ${d.id}`, partnerId: "P-1", invoiceDate: d.date, status: d.status, documentType: "SALE", totalAmount: 1000, taxAmount: 100, billingStatus: "UNBILLED", ...audit });
    },
  },
  {
    name: "請求(sales-billing)",
    api: asUserWithScreenPermissions(billingRouter, SALES_SCREEN_RESOURCES),
    noPermissionApi: asUserWithScreenPermissions(billingRouter, []),
    prefix: "BL-",
    insert: async (d) => {
      await db.insert(schema.billingHeaders).values({ id: d.id, title: `請求 ${d.id}`, partnerId: "P-1", billingDate: d.date, mode: "NORMAL", status: d.status, totalAmount: 0, taxAmount: 0, ...audit });
    },
  },
  {
    name: "発注(purchase-orders)",
    api: asUserWithScreenPermissions(purchaseOrdersRouter, PURCHASE_SCREEN_RESOURCES),
    noPermissionApi: asUserWithScreenPermissions(purchaseOrdersRouter, []),
    prefix: "PO-",
    insert: async (d) => {
      await db.insert(schema.orders).values({ id: d.id, title: `発注 ${d.id}`, partnerId: "P-1", orderDate: d.date, status: d.status, totalAmount: 1000, taxAmount: 100, ...audit });
    },
  },
  {
    name: "支払(purchase-payments)",
    api: asUserWithScreenPermissions(paymentRouter, PURCHASE_SCREEN_RESOURCES),
    noPermissionApi: asUserWithScreenPermissions(paymentRouter, []),
    prefix: "PAY-",
    insert: async (d) => {
      await db.insert(schema.paymentHeaders).values({ id: d.id, title: `支払 ${d.id}`, partnerId: "P-1", paymentDate: d.date, mode: "NORMAL", status: d.status, totalAmount: 0, taxAmount: 0, ...audit });
    },
  },
  {
    name: "出荷指示(shipment-instructions)",
    api: asUserWithScreenPermissions(shipmentInstructionsRouter, INVENTORY_SCREEN_RESOURCES),
    noPermissionApi: asUserWithScreenPermissions(shipmentInstructionsRouter, []),
    prefix: "SHI-",
    insert: async (d) => {
      await db.insert(schema.itemShipmentInstructions).values({ id: d.id, partnerId: "P-1", warehouseId: "WH-1", instructedShipDate: d.date, status: d.status, salesOrderId: null, createdBy: "user-001", createdAt: d.date });
    },
  },
  {
    name: "入荷指示(receipt-instructions)",
    api: asUserWithScreenPermissions(receiptInstructionsRouter, INVENTORY_SCREEN_RESOURCES),
    noPermissionApi: asUserWithScreenPermissions(receiptInstructionsRouter, []),
    prefix: "RI-",
    insert: async (d) => {
      await db.insert(schema.itemReceiptInstructions).values({ id: d.id, partnerId: "P-1", warehouseId: "WH-1", instructedReceiveDate: d.date, status: d.status, orderId: null, createdBy: "user-001", createdAt: d.date });
    },
  },
  {
    // 納品書の画面(DeliveryNotePanel)は出庫履歴の一覧から読む
    name: "納品書の元になる出庫履歴(stock-shipments)",
    api: asUserWithScreenPermissions(stockShipmentsRouter, INVENTORY_SCREEN_RESOURCES),
    noPermissionApi: asUserWithScreenPermissions(stockShipmentsRouter, []),
    prefix: "SH-",
    insert: async (d) => {
      await db.insert(schema.itemShipmentHeaders).values({ id: d.id, partnerId: "P-1", salesOrderId: null, shippedDate: d.date, status: d.status, createdBy: "user-001", createdAt: d.date });
    },
  },
  {
    // 検収書の画面(AcceptanceInspectionPanel)は入庫履歴の一覧から読む
    name: "検収書の元になる入庫履歴(stock-receipts)",
    api: asUserWithScreenPermissions(stockReceiptsRouter, INVENTORY_SCREEN_RESOURCES),
    noPermissionApi: asUserWithScreenPermissions(stockReceiptsRouter, []),
    prefix: "RC-",
    insert: async (d) => {
      await db.insert(schema.itemReceiptHeaders).values({ id: d.id, partnerId: "P-1", orderId: null, receivedDate: d.date, status: d.status, createdBy: "user-001", createdAt: d.date });
    },
  },
];

async function call(api: Api, path: string) {
  const ctx = createExecutionContext();
  const res = await api.request(path, {}, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** 一覧の行。page・limit を付けない時は配列、付けた時は { data, pagination }(一覧 API によって違う) */
async function listRowsOf(api: Api, query: string): Promise<Array<Record<string, unknown> & { id: string }>> {
  const res = await call(api, `/?${query}`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as unknown;
  return (Array.isArray(body) ? body : (body as { data: unknown[] }).data) as never;
}

/** 一覧(page・limit を付けない時は配列)の ID と、select-all の ID(items の中の ID) */
const idsOfList = (rows: Array<{ id: string }>) => rows.map((r) => r.id).sort();
const idsOfItems = (body: { items: Array<{ id: string }> }) => body.items.map((r) => r.id).sort();

for (const e of entities) {
  describe(`PERF-12 select-all: ${e.name}`, () => {
    beforeEach(async () => {
      await clearAll();
      await seedCommon();
      for (const d of docsOf(e.prefix)) {
        await e.insert(d);
      }
    });

    it("条件なしで、一覧と同じ ID の全件を items で返す", async () => {
      const listRows = await listRowsOf(e.api, "page=1&limit=500");

      const res = await call(e.api, "/select-all");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: Array<{ id: string }> };
      expect(idsOfItems(body)).toEqual(idsOfList(listRows));
      expect(body.items).toHaveLength(5);
    });

    it("検索条件で絞った一覧と同じ ID を返す", async () => {
      const listRows = await listRowsOf(e.api, "page=1&limit=500&status=DRAFT");
      expect(listRows).toHaveLength(1);

      const res = await call(e.api, "/select-all?status=DRAFT");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: Array<{ id: string }> };
      expect(idsOfItems(body)).toEqual(idsOfList(listRows));
    });

    it("page・limit・sort を渡しても無視して全件を返す", async () => {
      const res = await call(e.api, "/select-all?page=1&limit=1&sortBy=id&sortOrder=desc");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: Array<{ id: string }> };
      expect(body.items).toHaveLength(5);
    });

    it("項目の形は一覧の項目と同じ", async () => {
      const listRows = await listRowsOf(e.api, "page=1&limit=500");
      const body = (await (await call(e.api, "/select-all")).json()) as { items: Array<Record<string, unknown>> };
      expect(Object.keys(body.items[0]).sort()).toEqual(Object.keys(listRows[0]).sort());
    });

    it("権限を持たない利用者でも、一覧と同じ状態(参照は一覧と同じ扱い)", async () => {
      const list = await call(e.noPermissionApi, "/?page=1&limit=500");
      const res = await call(e.noPermissionApi, "/select-all");
      expect(res.status).toBe(list.status);
      expect(list.status).toBe(200);
    });
  });
}

describe("PERF-12 select-all: 上限(1,000 件)", () => {
  beforeEach(async () => {
    await clearAll();
    await seedCommon();
  });

  it("上限を超えると 400 で、条件を絞るよう求める。上限ちょうどなら 200", async () => {
    const api = asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES);
    const rows = Array.from({ length: BULK_SELECT_MAX + 1 }, (_, k) => ({
      id: `SO-BULK-${String(k).padStart(5, "0")}`,
      title: null,
      partnerId: "P-1",
      orderDate: now,
      status: "APPROVED",
      totalAmount: 0,
      taxAmount: 0,
      ...audit,
    }));
    for (let i = 0; i < rows.length; i += 50) {
      await db.batch(rows.slice(i, i + 50).map((r) => db.insert(schema.salesOrders).values(r)) as never);
    }

    const over = await call(api, "/select-all");
    expect(over.status).toBe(400);
    const overBody = (await over.json()) as { success: boolean; message: string };
    expect(overBody.message).toBe(bulkSelectTooManyMessage(BULK_SELECT_MAX));
    expect(overBody.message).toBe("条件に合う件数が多すぎます。条件を絞ってください(上限 1,000 件)");

    // 一覧は従来どおり(件数の確認に使う)
    const list = await call(api, "/?page=1&limit=1");
    expect(((await list.json()) as { pagination: { total: number } }).pagination.total).toBe(BULK_SELECT_MAX + 1);

    // 1 件減らして上限ちょうどにする
    await db.delete(schema.salesOrders).where(eq(schema.salesOrders.id, rows[0].id));
    const atLimit = await call(api, "/select-all");
    expect(atLimit.status).toBe(200);
    expect(((await atLimit.json()) as { items: unknown[] }).items).toHaveLength(BULK_SELECT_MAX);
  }, 120_000);
});

// 承認タスク(my-pending)は、ログインした本人が承認者の承認待ちだけを返す。実データで一覧と select-all を比べる
describe("PERF-12 select-all: 承認タスク(workflow-tasks/my-pending)", () => {
  const wfDb = db;
  const seedWorkflow = async () => {
    await clearAll();
    await wfDb.delete(schema.masterApprovalContexts);
    await wfDb.delete(schema.masterApprovalRequests);
    await wfDb.delete(schema.workflowLogs);
    await wfDb.delete(schema.approvalFlowSteps);
    await wfDb.delete(schema.approvalFlows);
    await wfDb.delete(schema.partners);
    await wfDb.delete(schema.userRoles);
    await wfDb.delete(schema.roles);
    await wfDb.delete(schema.users);
    await env.COMPANY_SETTINGS.delete("config");

    for (const id of ["approver_role", "other_role"]) {
      await wfDb.insert(schema.roles).values({ id, name: id, createdAt: now });
    }
    for (const [id, roleId] of [["applicant-1", null], ["approver-1", "approver_role"], ["stranger-1", "other_role"]] as const) {
      await wfDb.insert(schema.users).values({ id, employeeNumber: `EMP-${id}`, email: `${id}@example.com`, name: id, isActive: true, createdAt: now, updatedAt: now });
      if (roleId) await wfDb.insert(schema.userRoles).values({ userId: id, roleId, departmentSurrogateId: null });
    }
    await wfDb.insert(schema.approvalFlows).values({ id: "flow-partners", name: "flow-partners", requestType: "master_partners", minAmount: 0, maxAmount: 999999999, isActive: true });
    await wfDb.insert(schema.approvalFlowSteps).values({ id: "flow-partners-step-1", flowId: "flow-partners", stepOrder: 1, approverRoleId: "approver_role" });

    for (let i = 1; i <= 4; i++) {
      await wfDb.insert(schema.partners).values({ id: `P-W${i}`, name: `承認対象${i}`, createdBy: "applicant-1", createdAt: now, updatedBy: "applicant-1", updatedAt: now });
      await wfDb.insert(schema.masterApprovalRequests).values({
        id: `req-${i}`,
        targetType: "master_partners",
        targetId: `P-W${i}`,
        requestType: "master_partners",
        status: "PENDING",
        applicantId: "applicant-1",
        createdAt: now,
        updatedAt: now,
      });
    }
    // log-1〜3: approver-1 が承認者(approver_role)。log-4: stranger-1 だけが承認者(other_role)
    for (let i = 1; i <= 4; i++) {
      await wfDb.insert(schema.workflowLogs).values({
        id: `log-${i}`,
        targetType: "master_partners",
        targetId: `P-W${i}`,
        approverRoleId: i === 4 ? "other_role" : "approver_role",
        layer: 1,
        status: "PENDING",
      });
    }
  };

  const logIdsOf = (rows: Array<{ logId: string }>) => rows.map((r) => r.logId).sort();

  beforeEach(seedWorkflow);

  it("一覧と select-all は、承認者本人の承認待ちだけを同じ ID で返す", async () => {
    const approver = asUserWithScreenPermissions(workflowTasksRouter, [], "approver-1");
    const list = await call(approver, "/my-pending?userId=approver-1");
    expect(list.status).toBe(200);
    const listRows = (await list.json()) as Array<{ logId: string }>;
    expect(logIdsOf(listRows)).toEqual(["log-1", "log-2", "log-3"]);

    const res = await call(approver, "/my-pending/select-all?userId=approver-1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ logId: string }> };
    expect(logIdsOf(body.items)).toEqual(logIdsOf(listRows));
    expect(body.items).toHaveLength(3);
  });

  it("他の利用者の承認待ち(log-4)は含まれない。その利用者には log-4 だけ返る", async () => {
    const approver = asUserWithScreenPermissions(workflowTasksRouter, [], "approver-1");
    const approverAll = (await (await call(approver, "/my-pending/select-all?userId=approver-1")).json()) as { items: Array<{ logId: string }> };
    expect(logIdsOf(approverAll.items)).not.toContain("log-4");

    const stranger = asUserWithScreenPermissions(workflowTasksRouter, [], "stranger-1");
    const strangerList = (await (await call(stranger, "/my-pending?userId=stranger-1")).json()) as Array<{ logId: string }>;
    const strangerAll = (await (await call(stranger, "/my-pending/select-all?userId=stranger-1")).json()) as { items: Array<{ logId: string }> };
    expect(logIdsOf(strangerList)).toEqual(["log-4"]);
    expect(logIdsOf(strangerAll.items)).toEqual(["log-4"]);
  });

  it("page・limit を渡しても無視して、承認者の全件(3件)を返す", async () => {
    const approver = asUserWithScreenPermissions(workflowTasksRouter, [], "approver-1");
    const res = await call(approver, "/my-pending/select-all?userId=approver-1&page=1&limit=1");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { items: unknown[] }).items).toHaveLength(3);
  });

  it("項目の形は一覧の項目と同じ", async () => {
    const approver = asUserWithScreenPermissions(workflowTasksRouter, [], "approver-1");
    const listRows = (await (await call(approver, "/my-pending?userId=approver-1")).json()) as Array<Record<string, unknown>>;
    const body = (await (await call(approver, "/my-pending/select-all?userId=approver-1")).json()) as { items: Array<Record<string, unknown>> };
    expect(Object.keys(body.items[0]).sort()).toEqual(Object.keys(listRows[0]).sort());
  });

  it("ログインしていなければ 401(一覧と同じ)", async () => {
    const list = await workflowTasksRouter.request("/my-pending?userId=approver-1", {}, env, createExecutionContext());
    const res = await workflowTasksRouter.request("/my-pending/select-all?userId=approver-1", {}, env, createExecutionContext());
    expect(list.status).toBe(401);
    expect(res.status).toBe(401);
  });
});

// 取引先で絞った一覧と select-all が同じ伝票を返す(請求・支払)。取引先 P-2 の伝票は 2 件
describe("PERF-12 select-all: 取引先で絞る(請求・支払)", () => {
  beforeEach(async () => {
    await clearAll();
    await seedCommon();
    await db.insert(schema.partners).values({ id: "P-2", name: "取引先B", creditLimit: 0, ...audit });
    for (let i = 1; i <= 4; i++) {
      const partnerId = i <= 2 ? "P-2" : "P-1";
      await db.insert(schema.billingHeaders).values({ id: `BL-${pad(i)}`, title: `請求 ${i}`, partnerId, billingDate: now, mode: "NORMAL", status: "APPROVED", totalAmount: 0, taxAmount: 0, ...audit });
      await db.insert(schema.paymentHeaders).values({ id: `PAY-${pad(i)}`, title: `支払 ${i}`, partnerId, paymentDate: now, mode: "NORMAL", status: "APPROVED", totalAmount: 0, taxAmount: 0, ...audit });
    }
  });

  it("請求: partnerId で絞った一覧と select-all が同じ ID", async () => {
    const api = asUserWithScreenPermissions(billingRouter, SALES_SCREEN_RESOURCES);
    const listRows = await listRowsOf(api, "page=1&limit=500&partnerId=P-2");
    expect(listRows.map((r) => r.id).sort()).toEqual(["BL-01", "BL-02"]);
    const body = (await (await call(api, "/select-all?partnerId=P-2")).json()) as { items: Array<{ id: string }> };
    expect(idsOfItems(body)).toEqual(idsOfList(listRows));
  });

  it("支払: partnerId で絞った一覧と select-all が同じ ID", async () => {
    const api = asUserWithScreenPermissions(paymentRouter, PURCHASE_SCREEN_RESOURCES);
    const listRows = await listRowsOf(api, "page=1&limit=500&partnerId=P-2");
    expect(listRows.map((r) => r.id).sort()).toEqual(["PAY-01", "PAY-02"]);
    const body = (await (await call(api, "/select-all?partnerId=P-2&page=1&limit=1")).json()) as { items: Array<{ id: string }> };
    expect(idsOfItems(body)).toEqual(idsOfList(listRows));
  });
});

// 受注: /select-all が /:id に取り込まれない(詳細の形でも 404 でも検証エラーでもなく、一覧の { items } が返る)
describe("PERF-12 select-all: /:id に取り込まれない(受注)", () => {
  beforeEach(async () => {
    await clearAll();
    await seedCommon();
    for (const d of docsOf("SO-")) {
      await db.insert(schema.salesOrders).values({ id: d.id, title: `受注 ${d.id}`, partnerId: "P-1", orderDate: d.date, status: d.status, totalAmount: 1000, taxAmount: 100, ...audit });
    }
  });

  it("GET /select-all は { items } を返し、詳細(/:id)の応答や 404・検証エラーにならない", async () => {
    const api = asUserWithScreenPermissions(salesOrdersRouter, SALES_SCREEN_RESOURCES);
    const res = await call(api, "/select-all");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown> & { items: unknown[] };
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items).toHaveLength(5);
    expect(body).not.toHaveProperty("id");
  });
});
