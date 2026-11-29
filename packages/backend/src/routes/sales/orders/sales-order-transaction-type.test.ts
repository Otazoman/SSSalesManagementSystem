import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { salesOrdersRouter } from "./index";
import { grantScreenPermissionsToRole, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// REQ-030 手順5: 受注の取引区分(通常/前受)。前受の印(isPrepaid)は取引区分が前受の受注にだけ付けられる。
// CSV でも入出力する。ヘルパーは sales-order-prepaid.service.test.ts と同じ形(複製)

const db = drizzle(env.DB, { schema });
const now = new Date();

async function cookie(userId = "applicant-1") {
  await grantScreenPermissionsToRole("user", SALES_SCREEN_RESOURCES);
  const token = await signSessionToken(
    {
      userId,
      employeeNumber: userId,
      name: "テストユーザー",
      role: "user",
      deptName: "テスト部署",
      companyName: "テスト会社",
      isAuditEnabled: true,
    },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

async function send(path: string, method: string, body: FormData) {
  const ctx = createExecutionContext();
  const res = await salesOrdersRouter.request(path, { method, headers: { Cookie: await cookie() }, body }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

function orderForm(payload: unknown) {
  const form = new FormData();
  form.append("orderData", JSON.stringify(payload));
  return form;
}

function csvForm(text: string) {
  const form = new FormData();
  form.append("file", new File([text], "sales_orders.csv", { type: "text/csv" }));
  return form;
}

const findOrder = async (id: string) =>
  (await db.select().from(schema.salesOrders).where(eq(schema.salesOrders.id, id)))[0] ?? null;

async function seedOrder(id: string, overrides: Partial<typeof schema.salesOrders.$inferInsert> = {}) {
  await db.insert(schema.salesOrders).values({
    id,
    title: `受注${id}`,
    partnerId: "partner-1",
    orderDate: now,
    status: "DRAFT",
    totalAmount: 11000,
    taxAmount: 1000,
    createdBy: "applicant-1",
    createdAt: now,
    updatedBy: "applicant-1",
    updatedAt: now,
    ...overrides,
  });
}

beforeEach(async () => {
  await db.delete(schema.salesOrderHistoryLogs);
  await db.delete(schema.salesOrderAttachments);
  await db.delete(schema.itemShipmentItems);
  await db.delete(schema.itemShipmentHeaders);
  await db.delete(schema.itemShipmentInstructionItems);
  await db.delete(schema.itemShipmentInstructions);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrderItemReservations);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.delete("config");

  await db.insert(schema.users).values({
    id: "applicant-1",
    employeeNumber: "applicant-1",
    email: "applicant-1@example.com",
    name: "営業担当",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({
    id: "partner-1",
    name: "得意先1",
    creditLimit: 0,
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
});

const base = { partnerId: "partner-1", orderDate: "2026-11-01", title: "受注", totalAmount: 11000, items: [] };

describe("REQ-030 手順5: 受注の取引区分", () => {
  it("取引区分を指定しない受注は「通常」で保存する", async () => {
    const res = await send("/register", "POST", orderForm(base));
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: string };
    expect((await findOrder(id))?.transactionType).toBe("NORMAL");
  });

  it("取引区分が「前受」の受注は前受の印を付けて保存できる", async () => {
    const res = await send("/register", "POST", orderForm({ ...base, transactionType: "ADVANCE", isPrepaid: true }));
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: string };
    expect(await findOrder(id)).toMatchObject({ transactionType: "ADVANCE", isPrepaid: true });
  });

  it("取引区分が「通常」の受注に前受の印を付けると 400 で保存しない", async () => {
    const res = await send("/register", "POST", orderForm({ ...base, isPrepaid: true }));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("取引区分が「通常」の受注には「前受」の印を付けられません");
    expect(await db.select().from(schema.salesOrders)).toHaveLength(0);
  });

  it("取引区分に NORMAL/ADVANCE 以外を送ると 400", async () => {
    expect((await send("/register", "POST", orderForm({ ...base, transactionType: "OTHER" }))).status).toBe(400);
  });

  it("更新で取引区分を送らない時は今の値を保つ。印が付いたままの既存の「通常」の受注も更新できる", async () => {
    await seedOrder("SO-ADV", { transactionType: "ADVANCE" });
    await seedOrder("SO-OLD", { isPrepaid: true });
    expect((await send("/SO-ADV", "PUT", orderForm({ ...base, title: "更新" }))).status).toBe(200);
    expect((await findOrder("SO-ADV"))?.transactionType).toBe("ADVANCE");
    expect((await send("/SO-OLD", "PUT", orderForm({ ...base, title: "更新", isPrepaid: true }))).status).toBe(200);
    expect(await findOrder("SO-OLD")).toMatchObject({ transactionType: "NORMAL", isPrepaid: true, title: "更新" });
  });

  it("更新で「通常」の受注に新しく前受の印を付けると 400", async () => {
    await seedOrder("SO-1");
    expect((await send("/SO-1", "PUT", orderForm({ ...base, isPrepaid: true }))).status).toBe(400);
    expect((await findOrder("SO-1"))?.isPrepaid).toBe(false);
  });
});

describe("REQ-030 手順5: 受注の取引区分の CSV", () => {
  it("CSV ダウンロードに取引区分の列を出す", async () => {
    await seedOrder("SO-ADV", { transactionType: "ADVANCE" });
    const ctx = createExecutionContext();
    const res = await salesOrdersRouter.request("/csv-download", { headers: { Cookie: await cookie() } }, env, ctx);
    await waitOnExecutionContext(ctx);
    const [header, row] = (await res.text()).split("\n");
    const columns = header.split(",").map((c) => c.replaceAll('"', ""));
    const index = columns.indexOf("transactionType");
    expect(index).toBeGreaterThanOrEqual(0);
    expect(row.split(",")[index]).toBe('"ADVANCE"');
  });

  it("CSV インポートで取引区分を取り込む。空欄なら「通常」、既存の受注で空欄なら今の値を保つ", async () => {
    await seedOrder("SO-KEEP", { transactionType: "ADVANCE" });
    const csv = [
      "id,partnerId,title,status,totalAmount,transactionType",
      "SO-ADV,partner-1,前受,DRAFT,1000,ADVANCE",
      "SO-NOR,partner-1,通常,DRAFT,1000,",
      "SO-KEEP,partner-1,保つ,DRAFT,1000,",
    ].join("\n");
    expect((await send("/bulk-register", "POST", csvForm(csv))).status).toBe(200);
    expect((await findOrder("SO-ADV"))?.transactionType).toBe("ADVANCE");
    expect((await findOrder("SO-NOR"))?.transactionType).toBe("NORMAL");
    expect((await findOrder("SO-KEEP"))?.transactionType).toBe("ADVANCE");
  });

  it("CSV の取引区分が NORMAL/ADVANCE 以外なら 400 で取り込まない", async () => {
    const csv = "id,partnerId,title,status,totalAmount,transactionType\nSO-X,partner-1,不正,DRAFT,1000,前受\n";
    const res = await send("/bulk-register", "POST", csvForm(csv));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("取引区分(transactionType)は NORMAL か ADVANCE で指定してください");
    expect(await findOrder("SO-X")).toBeNull();
  });
});
