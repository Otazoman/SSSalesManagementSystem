import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { SalesOrderRepository } from "./sales-order.repository";
import { SalesOrderQueryService } from "./sales-order-query.service";
import type { SearchOrdersQuery } from "./sales-order.schema";
import type { RequestScope } from "../../../platform/http/request-scope";

// BUG-161: 受注の一覧を150件で読んでも、添付が正しく各受注に付くこと
// (添付を一覧の件数分だけ絞り込む形から、受注IDごとに1回で振り分ける形に変えたため)
const db = drizzle(env.DB, { schema });
const now = new Date();
const TOTAL = 150;
const orderId = (i: number) => `SO-${String(i).padStart(3, "0")}`;

// 添付は10件ごとに先頭の受注に2件ずつ付ける(受注によって件数が違う形にする)
const attachmentsOf = (i: number) => (i % 10 === 0 ? [`${orderId(i)}-A`, `${orderId(i)}-B`] : []);

// 1文のバインド変数は100個までのため、小分けにして入れる
async function insertInChunks<T>(rows: T[], size: number, insert: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

beforeEach(async () => {
  await db.delete(schema.salesOrderAttachments);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.partners);
  await db.insert(schema.partners).values({ id: "P-LIST", name: "一覧用取引先", creditLimit: 0, createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });

  const orders = Array.from({ length: TOTAL }, (_, i) => ({
    id: orderId(i),
    partnerId: "P-LIST",
    orderDate: now,
    status: "DRAFT",
    totalAmount: 1100,
    taxAmount: 100,
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  }));
  await insertInChunks(orders, 5, (chunk) => db.insert(schema.salesOrders).values(chunk));

  const attachments = Array.from({ length: TOTAL }, (_, i) => attachmentsOf(i).map((id) => ({
    id,
    salesOrderId: orderId(i),
    fileName: `${id}.pdf`,
    storageType: "R2",
    fileType: "OTHER",
    uploadedById: "EMP001",
    uploadedAt: now,
  }))).flat();
  await insertInChunks(attachments, 5, (chunk) => db.insert(schema.salesOrderAttachments).values(chunk));
});

describe("SalesOrderQueryService.searchOrders(150件)", () => {
  it("150件の受注を全て返し、各受注には自分の添付だけが付く", async () => {
    const scope = { db, recordAudit: () => {}, requestUrl: "https://example.test/api/sales-orders" } as unknown as RequestScope;
    const service = new SalesOrderQueryService(new SalesOrderRepository(env.DB), scope);

    const result = await service.searchOrders({} as SearchOrdersQuery);

    expect(result).toHaveLength(TOTAL);
    for (let i = 0; i < TOTAL; i++) {
      const row = result.find((o) => o.id === orderId(i));
      expect(row, orderId(i)).toBeDefined();
      expect(row!.attachments.map((a) => a.id).sort(), orderId(i)).toEqual([...attachmentsOf(i)].sort());
    }
    expect(result.reduce((sum, o) => sum + o.attachments.length, 0)).toBe(30);
  });
});
