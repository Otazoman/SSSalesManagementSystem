import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import { findPendingUpdateTargetIds } from "./pending-approval-request";
import { IN_CHUNK_SIZE } from "../repository/chunked-fetch";

// BUG-158: 変更申請(UPDATE)が承認待ちの伝票 ID を調べる共通処理
const db = drizzle(env.DB, { schema });
const now = new Date("2026-12-01T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.masterApprovalRequests);
});

async function seedRequest(id: string, targetType: string, targetId: string, requestType: string, status: string) {
  await db.insert(schema.masterApprovalRequests).values({
    id,
    targetType,
    targetId,
    requestType,
    status,
    applicantId: "EMP001",
    createdAt: now,
    updatedAt: now,
  });
}

describe("findPendingUpdateTargetIds(BUG-158)", () => {
  it("ID が空なら空の集合を返す", async () => {
    expect(await findPendingUpdateTargetIds(db, "sales_quotes", [])).toEqual(new Set());
  });

  it("承認待ちの UPDATE 申請がある伝票だけを返す", async () => {
    await seedRequest("AR-1", "sales_quotes", "Q-1", "UPDATE", "PENDING");
    await seedRequest("AR-2", "sales_quotes", "Q-2", "REGISTER", "PENDING");
    await seedRequest("AR-3", "sales_quotes", "Q-3", "UPDATE", "REMANDED");
    await seedRequest("AR-4", "sales_orders", "Q-4", "UPDATE", "PENDING");
    const result = await findPendingUpdateTargetIds(db, "sales_quotes", ["Q-1", "Q-2", "Q-3", "Q-4", "Q-5"]);
    expect(result).toEqual(new Set(["Q-1"]));
  });

  it("REMANDED の UPDATE・PENDING の REGISTER だけ・申請なしは含めない", async () => {
    await seedRequest("AR-1", "sales_invoices", "I-1", "UPDATE", "REMANDED");
    await seedRequest("AR-2", "sales_invoices", "I-2", "REGISTER", "PENDING");
    const result = await findPendingUpdateTargetIds(db, "sales_invoices", ["I-1", "I-2", "I-3"]);
    expect(result.size).toBe(0);
  });

  it("80件を超える ID でも、指定した ID の中の承認待ちだけを返す", async () => {
    const ids = Array.from({ length: IN_CHUNK_SIZE + 5 }, (_, i) => `PO-${i}`);
    expect(ids.length).toBeGreaterThan(IN_CHUNK_SIZE);
    await seedRequest("AR-first", "purchase_orders", ids[0], "UPDATE", "PENDING");
    await seedRequest("AR-last", "purchase_orders", ids[ids.length - 1], "UPDATE", "PENDING");
    await seedRequest("AR-other", "purchase_orders", "PO-OUT", "UPDATE", "PENDING");
    const result = await findPendingUpdateTargetIds(db, "purchase_orders", ids);
    expect(result).toEqual(new Set([ids[0], ids[ids.length - 1]]));
  });

  // BUG-161: 件数が100を超えても(D1 の変数の上限に当たらず)、承認待ちの伝票だけが返る
  it("120件の ID を渡しても、承認待ちの変更申請がある伝票だけを返す", async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `SQ-B161-${i}`);
    const pendingIndexes = [0, 59, 119];
    for (const i of pendingIndexes) {
      await seedRequest(`AR-B161-P${i}`, "sales_quotes", ids[i], "UPDATE", "PENDING");
    }
    await seedRequest("AR-B161-R1", "sales_quotes", ids[1], "UPDATE", "REMANDED");
    await seedRequest("AR-B161-R2", "sales_quotes", ids[2], "UPDATE", "REMANDED");
    const result = await findPendingUpdateTargetIds(db, "sales_quotes", ids);
    expect(result).toEqual(new Set(pendingIndexes.map((i) => ids[i])));
  });
});
