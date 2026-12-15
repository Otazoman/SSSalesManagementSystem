import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { partnersRouter as partnersRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// PERF-13: 候補検索(keyword・types)・一括取得(by-ids)の検査
const partnersRouter = asUserWithScreenPermissions(partnersRouterBase, MASTER_SCREEN_RESOURCES);
const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.partnerContacts);
  await db.delete(schema.partners);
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
  const rows: Array<{ id: string; name: string; type: string; status: string }> = [
    { id: "C-001", name: "得意先one", type: "CUSTOMER", status: "active" },
    { id: "S-001", name: "仕入先two", type: "SUPPLIER", status: "active" },
    { id: "B-001", name: "両方three", type: "BOTH", status: "suspended" },
    { id: "P-001", name: "見込みfour", type: "PROSPECT", status: "temporary" },
    { id: "X-ONE", name: "別名", type: "CUSTOMER", status: "active" },
  ];
  for (const r of rows) {
    await db.insert(schema.partners).values({
      ...r,
      createdBy: "system",
      createdAt: now,
      updatedBy: "system",
      updatedAt: now,
    });
  }
});

async function get(path: string) {
  const ctx = createExecutionContext();
  const res = await partnersRouter.request(path, {}, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

type Row = { id: string; name: string; type: string; status: string; attachments: unknown[]; bankAccounts: unknown[] };
const ids = (rows: Row[]) => rows.map((r) => r.id).sort();

describe("GET / の keyword(候補検索)", () => {
  it("取引先コードか取引先名に含まれる行を返す", async () => {
    // 英字は大文字小文字を区別しない(「得意先one」にも一致する)
    expect(ids((await (await get("/?keyword=ONE")).json()) as Row[])).toEqual(["C-001", "X-ONE"]);
    expect(ids((await (await get("/?keyword=two")).json()) as Row[])).toEqual(["S-001"]);
    expect(ids((await (await get("/?keyword=001")).json()) as Row[])).toEqual(["B-001", "C-001", "P-001", "S-001"]);
  });

  it("keyword と status は AND で絞られる", async () => {
    const rows = (await (await get("/?keyword=001&status=active")).json()) as Row[];
    expect(ids(rows)).toEqual(["C-001", "S-001"]);
  });
});

describe("GET / の types(種別の一覧)", () => {
  it("カンマ区切りの種別に IN で絞る", async () => {
    const rows = (await (await get("/?types=CUSTOMER,BOTH")).json()) as Row[];
    expect(ids(rows)).toEqual(["B-001", "C-001", "X-ONE"]);
  });

  it("PROSPECT も指定できる", async () => {
    const rows = (await (await get("/?types=PROSPECT")).json()) as Row[];
    expect(ids(rows)).toEqual(["P-001"]);
  });

  it("既存の type は従来どおり動く(types と併用すると AND)", async () => {
    expect(ids((await (await get("/?type=SUPPLIER")).json()) as Row[])).toEqual(["S-001"]);
    expect(ids((await (await get("/?type=CUSTOMER&types=SUPPLIER,BOTH")).json()) as Row[])).toEqual([]);
  });

  it("WAREHOUSE(倉庫の取引先)も指定できる(全種別の絞り込み・履歴の検索で使う)", async () => {
    const now = new Date();
    await db.insert(schema.partners).values({
      id: "W-001",
      name: "倉庫one",
      type: "WAREHOUSE",
      status: "active",
      createdBy: "system",
      createdAt: now,
      updatedBy: "system",
      updatedAt: now,
    });
    expect(ids((await (await get("/?types=WAREHOUSE")).json()) as Row[])).toEqual(["W-001"]);
    expect(ids((await (await get("/?types=CUSTOMER,WAREHOUSE")).json()) as Row[])).toEqual(["C-001", "W-001", "X-ONE"]);
  });

  it("知らない種別は 400", async () => {
    const res = await get("/?types=CUSTOMER,FOO");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.message).toContain("FOO");
  });

  it("types を指定しなければ従来どおり全件", async () => {
    expect(((await (await get("/")).json()) as Row[]).length).toBe(5);
  });
});

describe("GET / の statuses(状態の一覧)", () => {
  it("カンマ区切りの状態に IN で絞る(停止中は含まない)", async () => {
    const rows = (await (await get("/?statuses=active,temporary")).json()) as Row[];
    expect(ids(rows)).toEqual(["C-001", "P-001", "S-001", "X-ONE"]);
  });

  it("既存の status は従来どおり動く(statuses と併用すると AND)", async () => {
    expect(ids((await (await get("/?status=suspended")).json()) as Row[])).toEqual(["B-001"]);
    expect(ids((await (await get("/?status=active&statuses=temporary")).json()) as Row[])).toEqual([]);
  });

  it("知らない状態は 400", async () => {
    const res = await get("/?statuses=active,closed");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain("closed");
  });
});

describe("GET /by-ids", () => {
  it("一覧と同じ形の取引先を返す(状態は問わない・順番は問わない)", async () => {
    const list = (await (await get("/")).json()) as Row[];
    const body = (await (await get("/by-ids?ids=B-001,C-001")).json()) as Row[];
    expect(ids(body)).toEqual(["B-001", "C-001"]);
    expect(body.find((r) => r.id === "C-001")).toEqual(list.find((r) => r.id === "C-001"));
    expect(body[0]).toHaveProperty("bankAccounts");
  });

  it("存在しないコードは含めない・空指定は []", async () => {
    expect(ids((await (await get("/by-ids?ids=NOPE,S-001")).json()) as Row[])).toEqual(["S-001"]);
    expect(await (await get("/by-ids?ids=")).json()).toEqual([]);
    expect(await (await get("/by-ids")).json()).toEqual([]);
  });

  it("200件を超えると 400 と説明文を返す", async () => {
    const over = Array.from({ length: 201 }, (_, i) => `X-${i}`).join(",");
    const res = await get(`/by-ids?ids=${over}`);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain("200件まで");
  });
});
