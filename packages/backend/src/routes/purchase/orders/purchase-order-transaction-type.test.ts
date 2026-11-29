import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { purchaseOrdersRouter } from "./index";
import { grantScreenPermissionsToRole, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// REQ-030 手順5: 発注の取引区分(通常/前払)。前払の印(isPaid)は取引区分が前払の発注にだけ付けられる。
// 前払申請(PREPAYMENT)の購買申請から作った発注は、取引区分を前払にする。CSV でも入出力する。
// ヘルパーは purchase-order-prepaid.service.test.ts と同じ形(複製)

const db = drizzle(env.DB, { schema });
const now = new Date();

async function cookie(userId = "buyer-1") {
  await grantScreenPermissionsToRole("user", PURCHASE_SCREEN_RESOURCES);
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
  const res = await purchaseOrdersRouter.request(path, { method, headers: { Cookie: await cookie() }, body }, env, ctx);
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
  form.append("file", new File([text], "purchase_orders.csv", { type: "text/csv" }));
  return form;
}

const findOrder = async (id: string) =>
  (await db.select().from(schema.orders).where(eq(schema.orders.id, id)))[0] ?? null;

async function seedOrder(id: string, overrides: Partial<typeof schema.orders.$inferInsert> = {}) {
  await db.insert(schema.orders).values({
    id,
    title: `発注${id}`,
    partnerId: "SUPP-1",
    orderDate: now,
    status: "DRAFT",
    totalAmount: 11000,
    taxAmount: 1000,
    createdBy: "buyer-1",
    createdAt: now,
    updatedBy: "buyer-1",
    updatedAt: now,
    ...overrides,
  });
}

async function seedRequisition(id: string, requestType: string) {
  await db.insert(schema.purchaseRequests).values({
    id,
    title: `購買申請${id}`,
    departmentSurrogateId: "dept-a",
    applicantId: "buyer-1",
    requestType,
    status: "APPROVED",
    totalAmount: 0,
    createdBy: "buyer-1",
    createdAt: now,
    updatedBy: "buyer-1",
    updatedAt: now,
  });
}

beforeEach(async () => {
  await db.delete(schema.orderAttachments);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.purchaseRequestItems);
  await db.delete(schema.purchaseRequests);
  await db.delete(schema.departments);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.delete("config");

  await db.insert(schema.users).values({
    id: "buyer-1",
    employeeNumber: "buyer-1",
    email: "buyer-1@example.com",
    name: "購買担当",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.departments).values({
    surrogateId: "dept-a",
    id: "D001",
    name: "資材部",
    validFrom: now,
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
  await db.insert(schema.partners).values({
    id: "SUPP-1",
    name: "仕入先1",
    type: "SUPPLIER",
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
});

const base = { partnerId: "SUPP-1", orderDate: "2026-11-01", totalAmount: 11000, items: [] };

describe("REQ-030 手順5: 発注の取引区分", () => {
  it("取引区分を指定しない発注は「通常」で保存する", async () => {
    expect((await send("/register", "POST", orderForm({ ...base, id: "PO-1" }))).status).toBe(200);
    expect((await findOrder("PO-1"))?.transactionType).toBe("NORMAL");
  });

  it("取引区分が「前払」の発注は前払の印を付けて保存できる", async () => {
    const res = await send("/register", "POST", orderForm({ ...base, id: "PO-1", transactionType: "ADVANCE", isPaid: true }));
    expect(res.status).toBe(200);
    expect(await findOrder("PO-1")).toMatchObject({ transactionType: "ADVANCE", isPaid: true });
  });

  it("取引区分が「通常」の発注に前払の印を付けると 400 で保存しない", async () => {
    const res = await send("/register", "POST", orderForm({ ...base, id: "PO-1", isPaid: true }));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("取引区分が「通常」の発注には「前払」の印を付けられません");
    expect(await findOrder("PO-1")).toBeNull();
  });

  it("取引区分に NORMAL/ADVANCE 以外を送ると 400", async () => {
    expect((await send("/register", "POST", orderForm({ ...base, id: "PO-1", transactionType: "OTHER" }))).status).toBe(400);
  });

  it("前払申請の購買申請から作った発注は「前払」になり、通常の購買申請からは「通常」になる", async () => {
    await seedRequisition("PR-PRE", "PREPAYMENT");
    await seedRequisition("PR-NOR", "CONSUMABLE");
    expect((await send("/register", "POST", orderForm({ ...base, id: "PO-PRE", requestId: "PR-PRE" }))).status).toBe(200);
    expect((await send("/register", "POST", orderForm({ ...base, id: "PO-NOR", requestId: "PR-NOR" }))).status).toBe(200);
    expect((await findOrder("PO-PRE"))?.transactionType).toBe("ADVANCE");
    expect((await findOrder("PO-NOR"))?.transactionType).toBe("NORMAL");
  });

  it("更新で取引区分を送らない時は今の値を保つ。印が付いたままの既存の「通常」の発注も更新できる", async () => {
    await seedOrder("PO-ADV", { transactionType: "ADVANCE" });
    await seedOrder("PO-OLD", { isPaid: true });
    expect((await send("/PO-ADV", "PUT", orderForm({ ...base, title: "更新" }))).status).toBe(200);
    expect((await findOrder("PO-ADV"))?.transactionType).toBe("ADVANCE");
    expect((await send("/PO-OLD", "PUT", orderForm({ ...base, title: "更新", isPaid: true }))).status).toBe(200);
    expect(await findOrder("PO-OLD")).toMatchObject({ transactionType: "NORMAL", isPaid: true, title: "更新" });
  });

  it("更新で「通常」の発注に新しく前払の印を付けると 400", async () => {
    await seedOrder("PO-1");
    expect((await send("/PO-1", "PUT", orderForm({ ...base, isPaid: true }))).status).toBe(400);
    expect((await findOrder("PO-1"))?.isPaid).toBe(false);
  });
});

describe("REQ-030 手順5: 発注の取引区分の CSV", () => {
  it("CSV ダウンロードに取引区分の列を出す", async () => {
    await seedOrder("PO-ADV", { transactionType: "ADVANCE" });
    const ctx = createExecutionContext();
    const res = await purchaseOrdersRouter.request("/csv-download", { headers: { Cookie: await cookie() } }, env, ctx);
    await waitOnExecutionContext(ctx);
    const [header, row] = (await res.text()).split("\n");
    const columns = header.split(",").map((c) => c.replaceAll('"', ""));
    const index = columns.indexOf("transactionType");
    expect(index).toBeGreaterThanOrEqual(0);
    expect(row.split(",")[index]).toBe('"ADVANCE"');
  });

  it("CSV インポートで取引区分を取り込む。空欄なら「通常」、既存の発注で空欄なら今の値を保つ", async () => {
    await seedOrder("PO-KEEP", { transactionType: "ADVANCE" });
    const csv = [
      "id,partnerId,title,status,totalAmount,transactionType",
      "PO-ADV,SUPP-1,前払,DRAFT,1000,ADVANCE",
      "PO-NOR,SUPP-1,通常,DRAFT,1000,",
      "PO-KEEP,SUPP-1,保つ,DRAFT,1000,",
    ].join("\n");
    expect((await send("/bulk-register", "POST", csvForm(csv))).status).toBe(200);
    expect((await findOrder("PO-ADV"))?.transactionType).toBe("ADVANCE");
    expect((await findOrder("PO-NOR"))?.transactionType).toBe("NORMAL");
    expect((await findOrder("PO-KEEP"))?.transactionType).toBe("ADVANCE");
  });

  it("CSV の取引区分が NORMAL/ADVANCE 以外なら 400 で取り込まない", async () => {
    const csv = "id,partnerId,title,status,totalAmount,transactionType\nPO-X,SUPP-1,不正,DRAFT,1000,前払\n";
    const res = await send("/bulk-register", "POST", csvForm(csv));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("取引区分(transactionType)は NORMAL か ADVANCE で指定してください");
    expect(await findOrder("PO-X")).toBeNull();
  });
});
