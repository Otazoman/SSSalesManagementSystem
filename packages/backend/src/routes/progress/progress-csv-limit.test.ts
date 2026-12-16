// PERF-14: 進捗 CSV は上限(CSV_MAX_ROWS 行 / CSV_MAX_SCAN 起点)を超えるとき、途中まで切らずに 400 にする
import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import { progressRouter as progressRouterBase } from "./index";
import { asUserWithScreenPermissions, OTHER_SCREEN_RESOURCES } from "../../../test/support/screen-permission";

// TSK-008: 進捗確認の画面の権限を持つユーザーとして呼ぶ(index.test.ts と同じ)
const progressRouter = asUserWithScreenPermissions(progressRouterBase, OTHER_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-01T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

const LIMIT_MESSAGE = "件数が多すぎます。条件を絞ってください(上限 1,000 行)";

beforeEach(async () => {
  await db.delete(schema.documentCompletionOverrides);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.users);
  await db.delete(schema.partners);

  await db.insert(schema.partners).values({ id: "P-1", name: "テスト商事", type: "CUSTOMER", ...audit });
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "emp001@example.com",
    name: "営業太郎",
    createdAt: now,
    updatedAt: now,
  });
});

async function callCsv(query: string) {
  const ctx = createExecutionContext();
  const res = await progressRouter.request(`/csv-download?${query}`, {}, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

// 受注(明細なし)を進行中(PENDING)で count 件入れる。D1 の変数上限(100)を超えないよう、文ごとに変数は少なく、batch は100文ずつ送る
async function seedPendingOrders(count: number) {
  const statements = [];
  for (let i = 0; i < count; i++) {
    statements.push(
      db.insert(schema.salesOrders).values({
        id: `SO-${String(i).padStart(5, "0")}`,
        partnerId: "P-1",
        orderDate: new Date(now.getTime() - i * 60000),
        status: "PENDING",
        salesPersonEmployeeNumber: "EMP001",
        totalAmount: 0,
        taxAmount: 0,
        ...audit,
      }),
    );
  }
  for (let i = 0; i < statements.length; i += 100) {
    await db.batch(statements.slice(i, i + 100) as [(typeof statements)[number], ...(typeof statements)[number][]]);
  }
}

describe("PERF-14: 進捗CSVの上限", () => {
  it("上限内なら200で、従来どおりの CSV(見出し+行)を返す", async () => {
    await seedPendingOrders(3);
    const res = await callCsv("state=in_progress");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    const lines = (await res.text()).split("\n");
    expect(lines[0]).toContain("起点伝票番号");
    expect(lines).toHaveLength(1 + 3);
    expect(lines[1]).toContain('"SO-00000"');
  });

  it("行数がちょうど上限(1,000行)なら200のまま", async () => {
    await seedPendingOrders(1000);
    const res = await callCsv("state=all");
    expect(res.status).toBe(200);
    expect((await res.text()).split("\n")).toHaveLength(1 + 1000);
  });

  it("行数が上限(1,000行)を超えたら400で、件数超過の案内を返す(CSVは返さない)", async () => {
    await seedPendingOrders(1001);
    const res = await callCsv("state=all");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message?: string };
    expect(body.message).toBe(LIMIT_MESSAGE);
  });

  it("走査の上限(2,000起点)で止まり、未走査の起点が残るなら400(完了の絞り込みで行が0件でも超過にする)", async () => {
    // 進行中の受注だけを入れ、完了のみの絞り込みでは行が0件になる。走査は上限まで行われ、残りの起点がある
    await seedPendingOrders(2001);
    const res = await callCsv("state=completed");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message?: string };
    expect(body.message).toBe(LIMIT_MESSAGE);
  });

  it("走査の上限(2,000起点)ちょうどで起点が尽きるなら、続きが無いので200", async () => {
    await seedPendingOrders(2000);
    const res = await callCsv("state=completed");
    expect(res.status).toBe(200);
    expect((await res.text()).split("\n")).toHaveLength(1);
  });
});
