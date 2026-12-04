import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { createDb } from "../../../platform/db/create-db";
import { analyticsItemCategoriesRouter as routerBase } from "./index";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { seedUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { queryCountingEnv } from "../../../../test/support/query-counter";
import { auditColumns, insertEach } from "../common/analytics-test-fixtures";
import {
  itemCategoryListResponseSchema,
  itemCategoryItemsResponseSchema,
  replaceItemCategoryItemsResponseSchema,
} from "shared/analytics/item-categories";
import { successMessageResponseSchema } from "shared/validation/success-message";

const router = asUserWithScreenPermissions(routerBase, ["analytics_item_categories"]);
const db = createDb(env.DB);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

async function call(path: string, init: RequestInit = {}, e: unknown = validatingEnv, target = router) {
  const ctx = createExecutionContext();
  const res = await target.request(path, init, e, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const json = (method: string, body: unknown) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

function csvPost(path: string, csv: string, e: unknown = validatingEnv, target = router) {
  const form = new FormData();
  form.append("file", new File([csv], "sample.csv", { type: "text/csv" }));
  return call(path, { method: "POST", body: form }, e, target);
}

async function resetAndSeed(itemCount = 3) {
  await db.delete(schema.analysisItemCategoryItems);
  await db.delete(schema.analysisItemCategories);
  await db.delete(schema.items);
  await db.delete(schema.units);
  await db.delete(schema.rolePermissions);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.users);
  const now = new Date("2026-12-01T00:00:00Z");
  await db.insert(schema.users).values({ id: "user-001", employeeNumber: "EMP001", email: "t@example.com", name: "テスト", createdAt: now, updatedAt: now });
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...auditColumns });
  const items = Array.from({ length: itemCount }, (_, i) => ({
    id: itemCount === 3 ? `ITEM-${"ABC"[i]}` : `IT-${String(i + 1).padStart(4, "0")}`,
    name: itemCount === 3 ? `品目${"ABC"[i]}` : `品目${i + 1}`,
    baseUnitCode: "PCS",
    ...auditColumns,
  }));
  await insertEach(db, schema.items, items);
}

async function seedCategory(code: string, extra: Partial<typeof schema.analysisItemCategories.$inferInsert> = {}) {
  await db.insert(schema.analysisItemCategories).values({ code, name: `分類${code}`, sortOrder: 0, isActive: true, ...auditColumns, ...extra });
}

async function assignedItemIds(code: string): Promise<string[]> {
  const rows = await db.select().from(schema.analysisItemCategoryItems);
  return rows.filter((r) => r.categoryCode === code).map((r) => r.itemId).sort();
}

beforeEach(async () => {
  await resetAndSeed();
});

describe("権限", () => {
  it("画面の権限が無いユーザーは 403(参照・登録・取込も)", async () => {
    const cookie = await seedUserWithScreenPermissions("ic-noperm", []);
    const headers = { Cookie: cookie };
    expect((await call("/", { headers }, env)).status).toBe(403);
    expect((await call("/", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ code: "X", name: "x" }) }, env)).status).toBe(403);
  });

  it("参照だけの権限では、一覧は見られるが登録・削除は 403", async () => {
    const cookie = await seedUserWithScreenPermissions("ic-reader", ["analytics_item_categories:read"]);
    const raw = { request: (...a: Parameters<typeof routerBase.request>) => routerBase.request(...a) };
    const headers = { Cookie: cookie, "Content-Type": "application/json" };
    expect((await raw.request("/", { headers }, env)).status).toBe(200);
    expect((await raw.request("/", { method: "POST", headers, body: JSON.stringify({ code: "X", name: "x" }) }, env)).status).toBe(403);
    expect((await raw.request("/X", { method: "DELETE", headers }, env)).status).toBe(403);
  });
});

describe("分類の CRUD", () => {
  it("登録すると一覧に出る(品目数 0)。並び順・有効・メモは省略できる", async () => {
    const created = await call("/", json("POST", { code: " ab-1 ", name: "分類 1" }));
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ success: true, message: "分類を登録しました" });

    const list = await call("/");
    const body = (await list.json()) as unknown[];
    expect(v.safeParse(itemCategoryListResponseSchema, body).success).toBe(true);
    expect(body).toEqual([{ code: "AB-1", name: "分類 1", sortOrder: 0, isActive: true, memo: null, itemCount: 0 }]);
  });

  it("コードが重複したら 400、名前が空なら 400", async () => {
    await call("/", json("POST", { code: "X1", name: "a" }));
    const dup = await call("/", json("POST", { code: "x1", name: "b" }));
    expect(dup.status).toBe(400);
    expect((await dup.json()) as object).toEqual({ success: false, message: "この分類コードは既に登録されています" });
    expect((await call("/", json("POST", { code: "X2", name: "  " }))).status).toBe(400);
    expect((await call("/", json("POST", { code: "X3", name: "a", sortOrder: -1 }))).status).toBe(400);
  });

  it("includeInactive=false(既定)は無効の分類を出さず、true なら出す。不正な値は 400", async () => {
    await seedCategory("ACT");
    await seedCategory("OFF", { isActive: false });
    const active = (await (await call("/")).json()) as { code: string }[];
    expect(active.map((c) => c.code)).toEqual(["ACT"]);
    const all = (await (await call("/?includeInactive=true")).json()) as { code: string }[];
    expect(all.map((c) => c.code).sort()).toEqual(["ACT", "OFF"]);
    expect((await call("/?includeInactive=yes")).status).toBe(400);
  });

  it("更新は名前・並び順・有効・メモを変える。存在しない分類は 404", async () => {
    await seedCategory("UP");
    const res = await call("/UP", json("PUT", { name: "新名", sortOrder: 5, isActive: false, memo: "備考" }));
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
    const [row] = await db.select().from(schema.analysisItemCategories);
    expect(row).toMatchObject({ code: "UP", name: "新名", sortOrder: 5, isActive: false, memo: "備考" });
    expect((await call("/NOPE", json("PUT", { name: "a", sortOrder: 0, isActive: true, memo: null }))).status).toBe(404);
  });

  it("削除すると紐づけも消える。存在しない分類は 404", async () => {
    await seedCategory("DEL");
    await db.insert(schema.analysisItemCategoryItems).values([
      { categoryCode: "DEL", itemId: "ITEM-A", createdBy: "EMP001", createdAt: new Date() },
      { categoryCode: "DEL", itemId: "ITEM-B", createdBy: "EMP001", createdAt: new Date() },
    ]);
    const res = await call("/DEL", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(await db.select().from(schema.analysisItemCategories)).toHaveLength(0);
    expect(await db.select().from(schema.analysisItemCategoryItems)).toHaveLength(0);
    expect((await call("/DEL", { method: "DELETE" })).status).toBe(404);
  });
});

describe("分類の品目(紐づけ)", () => {
  it("一覧で紐づく品目を品目名つきで返す。PUT で全体を置き換える(1つの品目が複数の分類に入れる)", async () => {
    await seedCategory("C1");
    await seedCategory("C2");

    const put1 = await call("/C1/items", json("PUT", { itemIds: ["ITEM-B", "ITEM-A"] }));
    expect(put1.status).toBe(200);
    expect(v.safeParse(replaceItemCategoryItemsResponseSchema, await put1.json()).success).toBe(true);
    await call("/C2/items", json("PUT", { itemIds: ["ITEM-A"] }));

    expect(await assignedItemIds("C1")).toEqual(["ITEM-A", "ITEM-B"]);
    expect(await assignedItemIds("C2")).toEqual(["ITEM-A"]);

    const items = await call("/C1/items");
    const body = await items.json();
    expect(v.safeParse(itemCategoryItemsResponseSchema, body).success).toBe(true);
    expect(body).toEqual({ code: "C1", name: "分類C1", items: [{ itemId: "ITEM-A", name: "品目A" }, { itemId: "ITEM-B", name: "品目B" }] });

    // 置き換え: ITEM-B を外す。空配列で全部外す
    await call("/C1/items", json("PUT", { itemIds: ["ITEM-C"] }));
    expect(await assignedItemIds("C1")).toEqual(["ITEM-C"]);
    await call("/C1/items", json("PUT", { itemIds: [] }));
    expect(await assignedItemIds("C1")).toEqual([]);
    expect(await assignedItemIds("C2")).toEqual(["ITEM-A"]);
  });

  it("品目マスタに無い品目コードがあれば 400 で、何も書かない", async () => {
    await seedCategory("C1");
    await call("/C1/items", json("PUT", { itemIds: ["ITEM-A"] }));
    const res = await call("/C1/items", json("PUT", { itemIds: ["ITEM-B", "NO-SUCH"] }));
    expect(res.status).toBe(400);
    expect(await assignedItemIds("C1")).toEqual(["ITEM-A"]);
  });

  it("存在しない分類は 404(一覧も置き換えも)", async () => {
    expect((await call("/NOPE/items")).status).toBe(404);
    expect((await call("/NOPE/items", json("PUT", { itemIds: [] }))).status).toBe(404);
  });
});

describe("CSV(分類)", () => {
  it("出力は BOM 付きで、英語のヘッダーと true・false の表記になる", async () => {
    await seedCategory("E1", { name: "分類,1", memo: "行1\r\n行2" });
    const res = await call("/csv-download");
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("code,name,sortOrder,isActive,memo");
    expect(text).toContain('"E1","分類,1","0","true"');
  });

  it("取込は分類コードで登録・更新する。並び順・有効・メモの列が無い時は既存の値を残す", async () => {
    await seedCategory("UPD", { name: "旧", sortOrder: 7, isActive: false, memo: "残す" });
    const csv = "code,name\nUPD,新\nNEW,新規\n";
    const res = await csvPost("/bulk-register", csv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, message: "CSVから 2 件の分類を取り込みました" });
    const rows = await db.select().from(schema.analysisItemCategories);
    const upd = rows.find((r) => r.code === "UPD");
    const neu = rows.find((r) => r.code === "NEW");
    expect(upd).toMatchObject({ name: "新", sortOrder: 7, isActive: false, memo: "残す" });
    expect(neu).toMatchObject({ name: "新規", sortOrder: 0, isActive: true, memo: null });
  });

  it("行ごとの誤り(行番号つき)が1件でもあれば何も書かない", async () => {
    const csv = "code,name,sortOrder,isActive,memo\nOK1,良い,1,true,\nBAD,,x,?,\nOK1,重複,2,true,\n";
    const res = await csvPost("/bulk-register", csv);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain("3行目: 分類名が空です");
    expect(body.message).toContain("3行目: 並び順は0以上の整数で指定してください");
    expect(body.message).toContain("3行目: 有効は true か false で指定してください");
    expect(body.message).toContain("4行目: 分類コード「OK1」が 2行目と重複しています");
    expect(await db.select().from(schema.analysisItemCategories)).toHaveLength(0);
  });

  it("ヘッダーに分類コード・分類名が無ければ 400", async () => {
    const res = await csvPost("/bulk-register", "コード,名\nA,b\n");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("'code'");
  });

  it("紐づけの出力は分類コードと品目コードの組。取込は CSV に出た分類ごとに置き換える", async () => {
    await seedCategory("P1");
    await seedCategory("P2");
    await db.insert(schema.analysisItemCategoryItems).values([
      { categoryCode: "P1", itemId: "ITEM-A", createdBy: "EMP001", createdAt: new Date() },
      { categoryCode: "P2", itemId: "ITEM-A", createdBy: "EMP001", createdAt: new Date() },
    ]);
    const out = await (await call("/assignments/csv-download")).text();
    expect(out).toContain("categoryCode,itemId");
    expect(out).toContain('"P2","ITEM-A"');

    // P1 だけ CSV にある: P1 は ITEM-B に置き換わり、P2 はそのまま
    const res = await csvPost("/assignments/bulk-register", "categoryCode,itemId\nP1,ITEM-B\nP1,ITEM-C\n");
    expect(res.status).toBe(200);
    expect(await assignedItemIds("P1")).toEqual(["ITEM-B", "ITEM-C"]);
    expect(await assignedItemIds("P2")).toEqual(["ITEM-A"]);
  });

  it("紐づけの取込で、存在しない分類・品目があれば行ごとの誤りにし、何も書かない", async () => {
    await seedCategory("Q1");
    await db.insert(schema.analysisItemCategoryItems).values({ categoryCode: "Q1", itemId: "ITEM-A", createdBy: "EMP001", createdAt: new Date() });
    const csv = "categoryCode,itemId\nQ1,ITEM-B\nNOPE,ITEM-A\nQ1,NO-ITEM\n";
    const res = await csvPost("/assignments/bulk-register", csv);
    expect(res.status).toBe(400);
    const message = ((await res.json()) as { message: string }).message;
    expect(message).toContain("3行目: 分類コード「NOPE」が見つかりません");
    expect(message).toContain("4行目: 品目コード「NO-ITEM」が品目マスタにありません");
    expect(await assignedItemIds("Q1")).toEqual(["ITEM-A"]);
  });

  it("多い行数でも D1 を使う回数は一定(300 件の分類・300 件の紐づけ・50 回の上限より十分少ない)", async () => {
    await resetAndSeed(300);
    const categoryCsv = ["code,name,sortOrder"].concat(Array.from({ length: 300 }, (_, i) => `BULK-${i},分類${i},${i}`)).join("\n");
    const counter1 = queryCountingEnv();
    const form1 = new FormData();
    form1.append("file", new File([categoryCsv], "c.csv", { type: "text/csv" }));
    const res1 = await router.request("/bulk-register", { method: "POST", body: form1 }, counter1.env, createExecutionContext());
    expect(res1.status).toBe(200);
    expect(counter1.count).toBeLessThanOrEqual(10);

    const assignmentCsv = ["categoryCode,itemId"].concat(Array.from({ length: 300 }, (_, i) => `BULK-${i % 3},IT-${String(i + 1).padStart(4, "0")}`)).join("\n");
    const counter2 = queryCountingEnv();
    const form2 = new FormData();
    form2.append("file", new File([assignmentCsv], "a.csv", { type: "text/csv" }));
    const res2 = await router.request("/assignments/bulk-register", { method: "POST", body: form2 }, counter2.env, createExecutionContext());
    expect(res2.status).toBe(200);
    expect(counter2.count).toBeLessThanOrEqual(10);
    expect(await assignedItemIds("BULK-0")).toHaveLength(100);
  });
});
