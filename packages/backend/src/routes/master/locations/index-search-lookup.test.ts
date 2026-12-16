import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { locationsRouter as locationsRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// 候補検索(keyword)と一括取得(by-ids)の検査。ロケーションの一覧の既存の挙動は index.test.ts で固定している
const locationsRouter = asUserWithScreenPermissions(locationsRouterBase, MASTER_SCREEN_RESOURCES);
const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.locations);
  await db.delete(schema.warehouses);
  await db.delete(schema.users);
  const now = new Date();
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  for (const id of ["WH1", "WH2"]) {
    await db.insert(schema.warehouses).values({
      id,
      name: `倉庫${id}`,
      email: null,
      status: "active",
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
  }
  const rows: Array<{ id: string; warehouseId: string; name: string; status: string }> = [
    { id: "L-01", warehouseId: "WH1", name: "棚A", status: "active" },
    { id: "LOC-XY", warehouseId: "WH1", name: "通路C", status: "active" },
    { id: "B-02", warehouseId: "WH1", name: "保管棚B", status: "suspended" },
    { id: "L-02", warehouseId: "WH2", name: "棚A2", status: "active" },
  ];
  for (const r of rows) {
    await db.insert(schema.locations).values({
      ...r,
      memo: null,
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
  }
});

async function get(path: string) {
  const ctx = createExecutionContext();
  const res = await locationsRouter.request(path, {}, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

type Row = { id: string; warehouseId: string; name: string; status: string };
const ids = (rows: Row[]) => rows.map((r) => r.id).sort();

describe("GET / の keyword(候補検索)", () => {
  it("ロケーションIDに含まれる行を返す(英字は大文字小文字を区別しない)", async () => {
    expect(ids((await (await get("/?keyword=loc-x")).json()) as Row[])).toEqual(["LOC-XY"]);
  });

  it("ロケーション名に含まれる行を返す(倉庫をまたぐ)", async () => {
    expect(ids((await (await get("/?keyword=棚")).json()) as Row[])).toEqual(["B-02", "L-01", "L-02"]);
  });

  it("keyword は他の条件(warehouseId・status)と AND で絞る", async () => {
    expect(ids((await (await get("/?keyword=棚&warehouseId=WH1")).json()) as Row[])).toEqual(["B-02", "L-01"]);
    expect(ids((await (await get("/?keyword=棚&warehouseId=WH1&status=active")).json()) as Row[])).toEqual(["L-01"]);
  });

  it("keyword の % や _ はワイルドカードではなく普通の文字として扱う", async () => {
    expect(await (await get("/?keyword=%25")).json()).toEqual([]);
  });

  it("keyword が空白だけなら絞り込まない", async () => {
    expect((await (await get("/?keyword=%20%20")).json() as Row[])).toHaveLength(4);
  });
});

describe("GET /by-ids", () => {
  it("指定したIDの行を、一覧と同じ形の配列で返す(状態は問わない)", async () => {
    const res = await get("/by-ids?ids=B-02,NOPE,L-01");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<Record<string, unknown>>;
    expect(body.map((r) => r.id).sort()).toEqual(["B-02", "L-01"]);
    expect(body.find((r) => r.id === "B-02")).toMatchObject({ warehouseId: "WH1", name: "保管棚B", status: "suspended" });
    expect(Object.keys(body[0]).sort()).toEqual(
      ["createdAt", "createdBy", "id", "memo", "name", "status", "updatedAt", "updatedBy", "warehouseId"].sort(),
    );
  });

  it("ids が未指定・空なら []", async () => {
    expect(await (await get("/by-ids")).json()).toEqual([]);
    expect(await (await get("/by-ids?ids=")).json()).toEqual([]);
  });

  it("ids が200件を超えると400・件数の文言を返す", async () => {
    const over = Array.from({ length: 201 }, (_, i) => `X${i}`).join(",");
    const res = await get(`/by-ids?ids=${over}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ success: false, message: expect.stringContaining("200件まで") });
  });

  it("ちょうど200件(重複を除いて)は受け付ける", async () => {
    const exact = Array.from({ length: 199 }, (_, i) => `X${i}`).join(",");
    const res = await get(`/by-ids?ids=L-01,${exact}`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Row[]).map((r) => r.id)).toEqual(["L-01"]);
  });
});
