import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { purchaseOrdersRouter } from "./index";
import { grantScreenPermissionsToRole, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// 発注の CSV 取込は取引先(partnerId)必須(保存と同じ)。空・空白の取引先の行があれば、行ごとの誤りを返し、1件も書かない。

const db = drizzle(env.DB, { schema });

const now = new Date();

async function buildSessionCookieHeader(userId: string): Promise<string> {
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

async function findOrder(id: string) {
  const rows = await db.select().from(schema.orders).where(eq(schema.orders.id, id));
  return rows[0] ?? null;
}

async function findOrderItems(orderId: string) {
  return db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId));
}

const csvHeader = "id,partnerId,title,orderDate,status,totalAmount,memo";
// 明細なしの行(取引先の判定だけを見る)
const rowOf = (id: string, partnerId: string, title = "取込確認") => `${id},${partnerId},${title},,DRAFT,3000,`;

async function importCsv(csvText: string) {
  const formData = new FormData();
  formData.append("file", new File([csvText], "purchase_orders.csv", { type: "text/csv" }));
  const ctx = createExecutionContext();
  const res = await purchaseOrdersRouter.request(
    "/bulk-register",
    {
      method: "POST",
      headers: { Cookie: await buildSessionCookieHeader("importer-1") },
      body: formData,
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

beforeEach(async () => {
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.partners);
  await env.COMPANY_SETTINGS.delete("config");

  await db.insert(schema.partners).values({
    id: "SUP-1",
    name: "仕入先SUP-1",
    type: "SUPPLIER",
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
});

describe("発注の CSV 取込: 取引先は必須", () => {
  it("取引先が空の行は、行ごとの誤りを返し、1件も書かない", async () => {
    const res = await importCsv(`${csvHeader}\n${rowOf("PO-PR-1", "SUP-1")}\n${rowOf("PO-PR-2", "")}\n`);

    expect(res.status).toBe(400);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.success).toBe(false);
    expect(body.message).toBe("3行目: 取引先を選択してください");
    expect(await findOrder("PO-PR-1")).toBeNull();
    expect(await findOrder("PO-PR-2")).toBeNull();
  });

  it("取引先が空白だけの行も、取引先が空として扱い、書き込まない", async () => {
    const res = await importCsv(`${csvHeader}\n${rowOf("PO-PR-3", "   ")}\n`);

    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain("取引先を選択してください");
    expect(await findOrder("PO-PR-3")).toBeNull();
  });

  it("取引先が入っている行は取り込まれ、取引先が保存される", async () => {
    const res = await importCsv(`${csvHeader}\n${rowOf("PO-PR-4", " SUP-1 ")}\n`);

    expect(res.status).toBe(200);
    const order = await findOrder("PO-PR-4");
    expect(order?.partnerId).toBe("SUP-1");
  });

  it("取引先が空の行が1つでもあれば、取引先の入った行も取り込まない", async () => {
    const res = await importCsv(`${csvHeader}\n${rowOf("PO-PR-5", "SUP-1")}\n${rowOf("PO-PR-6", "")}\n`);

    expect(res.status).toBe(400);
    expect(await findOrder("PO-PR-5")).toBeNull();
    expect(await findOrder("PO-PR-6")).toBeNull();
  });

  it("明細つきの行で取引先が空なら、明細も書かない", async () => {
    const csv = `id,partnerId,title,orderDate,status,totalAmount,memo,itemId,quantity,unitPrice,itemMemo\nPO-PR-7,,明細確認,,DRAFT,3000,,ITEM-X,3,1000,\n`;
    const res = await importCsv(csv);

    expect(res.status).toBe(400);
    expect(await findOrder("PO-PR-7")).toBeNull();
    expect(await findOrderItems("PO-PR-7")).toEqual([]);
  });
});
