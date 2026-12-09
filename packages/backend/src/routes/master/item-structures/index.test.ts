import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { itemStructuresRouter as itemStructuresRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、マスタの画面の権限を持つユーザーとして呼ぶ(cookie を付けた呼び出しは、その cookie のまま)
const itemStructuresRouter = asUserWithScreenPermissions(itemStructuresRouterBase, MASTER_SCREEN_RESOURCES);

/**
 * 2-2(エラー処理統一)前の現状挙動を固定するキャラクタリゼーションテスト。
 */

const db = drizzle(env.DB, { schema });

async function seedItem(id: string, status = "active") {
  const now = new Date();
  await db.insert(schema.items).values({
    id,
    name: `品目${id}`,
    baseUnitCode: "PCS",
    status,
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
}

beforeEach(async () => {
  // items を参照する他テーブル(他テストファイルの残留データを含む)を先に削除する
  await db.delete(schema.itemStructures);
  await db.delete(schema.itemPrices);
  await db.delete(schema.itemAttachments);
  await db.delete(schema.items);
  await db.delete(schema.units);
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
  await db.insert(schema.units).values({
    code: "PCS",
    name: "個",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

async function postJson(path: string, body: unknown) {
    const ctx = createExecutionContext();
  const _res = await itemStructuresRouter.request(
    path,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    env, ctx
  );
  await waitOnExecutionContext(ctx);
  return _res;
}

describe("POST /register", () => {
  it("親子が同一IDは400・固定メッセージを返す", async () => {
    await seedItem("ITEM-A");
    const res = await postJson("/register", {
      parentItemId: "ITEM-A",
      childItemId: "ITEM-A",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message:
        "統制エラー: 自分自身を構成部品(子品目)として登録することはできません",
    });
  });

  it("子品目が存在しない場合は400・固定メッセージを返す", async () => {
    await seedItem("ITEM-A");
    const res = await postJson("/register", {
      parentItemId: "ITEM-A",
      childItemId: "NOPE",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "指定された子部品が存在しません",
    });
  });

  it("子品目が停止中の場合は400・品名入りメッセージを返す", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B", "suspended");
    const res = await postJson("/register", {
      parentItemId: "ITEM-A",
      childItemId: "ITEM-B",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message:
        "統制エラー: 子部品「品目ITEM-B」は取引停止状態のため構成に採用できません",
    });
  });

  it("新規登録は200・リビジョン入りメッセージを返す", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    const res = await postJson("/register", {
      parentItemId: "ITEM-A",
      childItemId: "ITEM-B",
      revision: "2.0",
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      id: expect.any(String),
      message: "リビジョン [2.0] の親子構成を新規定義しました",
    });
  });

  it("既存の親子リビジョンへの再登録は200・更新メッセージを返す", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await postJson("/register", {
      parentItemId: "ITEM-A",
      childItemId: "ITEM-B",
      revision: "1.0",
      quantityRequired: 1,
    });
    const res = await postJson("/register", {
      parentItemId: "ITEM-A",
      childItemId: "ITEM-B",
      revision: "1.0",
      quantityRequired: 5,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      id: expect.any(String),
      message: "リビジョン [1.0] の構成数量を更新しました",
    });
  });

  it("同じ親・子・版の行をDBへ直接insertすると、一意制約(UNIQUE)違反で失敗する", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    const res = await postJson("/register", {
      parentItemId: "ITEM-A",
      childItemId: "ITEM-B",
      revision: "1.0",
    });
    expect(res.status).toBe(200);

    const now = new Date();
    // drizzle は D1 のエラーを包んで投げ直すため、元のエラー(cause)の文言で一意制約違反かを確かめる
    const error = await db
      .insert(schema.itemStructures)
      .values({
        id: "BOM-DUP-TEST",
        parentItemId: "ITEM-A",
        childItemId: "ITEM-B",
        quantityRequired: 1,
        revision: "1.0",
        validFrom: now,
        status: "temporary",
        createdBy: "user-001",
        createdAt: now,
        updatedBy: "user-001",
        updatedAt: now,
      })
      .then(
        () => null,
        (e: unknown) => e as Error & { cause?: unknown },
      );
    expect(error).not.toBeNull();
    expect(String(error?.cause ?? error)).toMatch(/UNIQUE constraint failed/);
  });
});

describe("DELETE /:id", () => {
  it("存在しないIDの削除は404・固定メッセージを返す", async () => {
        const ctx = createExecutionContext();
    const res = await itemStructuresRouter.request(
      "/NOPE",
      { method: "DELETE" },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "該当構成レコードが見つかりません",
    });
  });

  it("active状態の構成削除は400・無効化を先に要求する固定メッセージを返す", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await postJson("/register", {
      parentItemId: "ITEM-A",
      childItemId: "ITEM-B",
      revision: "1.0",
    });
        const ctx = createExecutionContext();
    const listRes = await itemStructuresRouter.request("/", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    const list = (await listRes.json()) as Array<{ id: string }>;
    const targetId = list[0].id;

        const ctx2 = createExecutionContext();
    const res = await itemStructuresRouter.request(
      `/${targetId}`,
      { method: "DELETE" },
      env, ctx2
    );
    await waitOnExecutionContext(ctx2);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "削除拒否: 無効化状態の構成定義のみ物理削除できます",
    });
  });

  it("無効化(suspend)済みIDの削除は200・固定メッセージを返す", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await postJson("/register", {
      parentItemId: "ITEM-A",
      childItemId: "ITEM-B",
      revision: "1.0",
    });
        const ctx = createExecutionContext();
    const listRes = await itemStructuresRouter.request("/", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    const list = (await listRes.json()) as Array<{ id: string }>;
    const targetId = list[0].id;

    const suspendCtx = createExecutionContext();
    await itemStructuresRouter.request(
      `/${targetId}/suspend`,
      { method: "POST" },
      env,
      suspendCtx,
    );
    await waitOnExecutionContext(suspendCtx);

        const ctx2 = createExecutionContext();
    const res = await itemStructuresRouter.request(
      `/${targetId}`,
      { method: "DELETE" },
      env, ctx2
    );
    await waitOnExecutionContext(ctx2);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "品目構成の定義を削除しました",
    });
  });
});

describe("POST /bulk-register", () => {
  it("既に使われている番号を別の親子組で再利用すると、400・行番号入りの番号の誤りを返す", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await seedItem("ITEM-C");
    // 既存の構成を1件作り、そのidを別の親子組で再利用してPK衝突を起こす
    await postJson("/register", {
      parentItemId: "ITEM-A",
      childItemId: "ITEM-B",
      revision: "1.0",
    });
        const ctx = createExecutionContext();
    const listRes = await itemStructuresRouter.request("/", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    const list = (await listRes.json()) as Array<{ id: string }>;
    const existingId = list[0].id;

    const csv = [
      "id,parentItemId,childItemId,quantityRequired,revision,validFrom,validTo,memo",
      `${existingId},ITEM-A,ITEM-C,1,2.0,,,`,
    ].join("\n");

    const formData = new FormData();
    formData.set("file", new File([csv], "bom.csv", { type: "text/csv" }));
        const ctx2 = createExecutionContext();
    const res = await itemStructuresRouter.request(
      "/bulk-register",
      { method: "POST", body: formData },
      env, ctx2
    );
    await waitOnExecutionContext(ctx2);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.success).toBe(false);
    expect(body.message).toBe(`2行目: 品目構成の番号[${existingId}]は既に使われています`);
  });

  // TSK-015: 1行ずつ書き込むため、書き込みの前に全行の必要数を確かめ、小数4桁以上があれば何も書き込まない
  it("必要数が小数4桁以上の行があれば、400・行番号入りの文言で止め、前の行も書き込まない", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await seedItem("ITEM-C");
    const csv = [
      "id,parentItemId,childItemId,quantityRequired,revision,validFrom,validTo,memo",
      ",ITEM-A,ITEM-B,1,1.0,,,",
      ",ITEM-A,ITEM-C,0.0005,1.0,,,",
    ].join("\n");
    const formData = new FormData();
    formData.set("file", new File([csv], "bom.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await itemStructuresRouter.request("/bulk-register", { method: "POST", body: formData }, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.message).toBe("3行目: 数量は小数3桁までで入力してください(0.0005)");

    const ctx2 = createExecutionContext();
    const listRes = await itemStructuresRouter.request("/", {}, env, ctx2);
    await waitOnExecutionContext(ctx2);
    expect(await listRes.json()).toEqual([]);
  });

  it("正常なCSVは200・件数入りメッセージを返す", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    const csv = [
      "id,parentItemId,childItemId,quantityRequired,revision,validFrom,validTo,memo",
      ",ITEM-A,ITEM-B,1,1.0,,,",
    ].join("\n");
    const formData = new FormData();
    formData.set("file", new File([csv], "bom.csv", { type: "text/csv" }));
        const ctx = createExecutionContext();
    const res = await itemStructuresRouter.request(
      "/bulk-register",
      { method: "POST", body: formData },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "CSVから 1 件の品目構成(BOM)データを正常に同期しました",
    });
  });
});

// 行の誤り(空欄・親子・品目の有無・取引停止・重複・番号・状態)は、書き込みの前に全行を確かめ、
// 誤りを行番号付きで全部並べて、1件も書かずに止める(BUG-039 と同じ方針)
describe("POST /bulk-register の行の誤り(全件か無し)", () => {
  const CSV_HEADER = "id,parentItemId,childItemId,quantityRequired,revision,validFrom,validTo,memo,status";

  async function bulk(lines: string[]) {
    const formData = new FormData();
    formData.set("file", new File([[CSV_HEADER, ...lines].join("\n")], "bom.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await itemStructuresRouter.request("/bulk-register", { method: "POST", body: formData }, env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }

  async function countStructures() {
    return (await db.select().from(schema.itemStructures)).length;
  }

  it("同じ親・子・版の行が CSV の中にあれば、後の行を最初の行の番号付きで400にし、何も書かない", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await seedItem("ITEM-C");
    const res = await bulk([
      ",ITEM-A,ITEM-B,1,1.0,,,,",
      ",ITEM-A,ITEM-C,1,1.0,,,,",
      ",ITEM-A,ITEM-B,2,,,,,",
    ]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe(
      "4行目: 親 ITEM-A / 子 ITEM-B / 版 1.0 は2行目と重複しています(同じ親・子・版の構成は1つのCSVに1行だけ書けます)",
    );
    expect(await countStructures()).toBe(0);
  });

  it("親品目コード・子部品コードが空欄の行は、行番号付きで400にし、何も書かない", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    const res = await bulk([
      ",ITEM-A,ITEM-B,1,1.0,,,,",
      ",,ITEM-B,1,1.0,,,,",
      ",ITEM-A,,1,1.0,,,,",
      ",,,1,1.0,,,,",
    ]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe(
      ["3行目: 親品目コードが空欄です", "4行目: 子部品コードが空欄です", "5行目: 親品目コード・子部品コードが空欄です"].join("\n"),
    );
    expect(await countStructures()).toBe(0);
  });

  it("全部空欄の行は無視し、ほかの行は通常どおり取り込む", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    const res = await bulk([",,,,,,,,", ",ITEM-A,ITEM-B,1,1.0,,,,"]);
    expect(res.status).toBe(200);
    expect(await countStructures()).toBe(1);
  });

  it("親と子が同じ品目の行は、行番号付きで400にし、何も書かない", async () => {
    await seedItem("ITEM-A");
    const res = await bulk([",ITEM-A,ITEM-A,1,1.0,,,,"]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe(
      "2行目: 親と子に同じ品目「ITEM-A」は指定できません(統制エラー: 自分自身を構成部品として登録することはできません)",
    );
    expect(await countStructures()).toBe(0);
  });

  it("存在しない親品目・子部品の行は、行番号付きで400にし、何も書かない", async () => {
    await seedItem("ITEM-A");
    const res = await bulk([",ITEM-X,ITEM-A,1,1.0,,,,", ",ITEM-A,ITEM-Y,1,1.0,,,,"]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe(
      ["2行目: 親品目「ITEM-X」が登録されていません", "3行目: 子部品「ITEM-Y」が登録されていません"].join("\n"),
    );
    expect(await countStructures()).toBe(0);
  });

  it("取引停止中の子部品の行は、行番号付きで400にし、何も書かない", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await seedItem("ITEM-S", "suspended");
    const res = await bulk([",ITEM-A,ITEM-B,1,1.0,,,,", ",ITEM-A,ITEM-S,1,1.0,,,,"]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe(
      "3行目: 統制エラー: 子部品「品目ITEM-S」は取引停止状態のため構成に採用できません",
    );
    expect(await countStructures()).toBe(0);
  });

  it("同じ番号(id)を別の親子組の新規行で2回使うと、2回目の行を番号付きで400にし、何も書かない", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await seedItem("ITEM-C");
    const res = await bulk(["BOM-SAME,ITEM-A,ITEM-B,1,1.0,,,,", "BOM-SAME,ITEM-A,ITEM-C,1,1.0,,,,"]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe(
      "3行目: 品目構成の番号[BOM-SAME]は既に使われています",
    );
    expect(await countStructures()).toBe(0);
  });

  it("状態の列が不正な行と、ほかの誤りの行は、まとめて行番号付きで400にし、何も書かない", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    const res = await bulk([
      ",ITEM-A,ITEM-B,1,1.0,,,,bogus",
      ",,ITEM-B,1,1.0,,,,",
    ]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe(
      [
        "2行目: ステータスは active・temporary・suspended のいずれかを指定してください",
        "3行目: 親品目コードが空欄です",
      ].join("\n"),
    );
    expect(await countStructures()).toBe(0);
  });
});

describe("GET /", () => {
  it("page/limit未指定時は配列をそのまま返す", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await postJson("/register", { parentItemId: "ITEM-A", childItemId: "ITEM-B" });
        const ctx = createExecutionContext();
    const res = await itemStructuresRouter.request("/", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ childItemId: string }>;
    expect(body).toHaveLength(1);
    expect(body[0].childItemId).toBe("ITEM-B");
  });

  it("page/limit指定時は既存の検索条件を維持したまま{data,pagination}形式で返す", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await seedItem("ITEM-C");
    await postJson("/register", { parentItemId: "ITEM-A", childItemId: "ITEM-B" });
    await postJson("/register", { parentItemId: "ITEM-A", childItemId: "ITEM-C" });
        const ctx = createExecutionContext();
    const res = await itemStructuresRouter.request(
      "/?parentItemId=ITEM-A&page=1&limit=1",
      {},
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: Array<{ childItemId: string }>;
      pagination: { page: number; limit: number; total: number; totalPages: number };
    };
    expect(body.data).toHaveLength(1);
    expect(body.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
  });

  it("page/limitを重複指定(配列)しても400にならず、従来どおり{data,pagination}形式で返す", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    const ctx = createExecutionContext();
    const res = await itemStructuresRouter.request("/?page=1&page=2", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: unknown[]; pagination: unknown };
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.pagination).toBeDefined();
  });
});
