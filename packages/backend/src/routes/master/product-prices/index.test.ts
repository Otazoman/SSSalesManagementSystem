import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import * as logSchema from "../../../db/audit-schema";
import { productPricesRouter as productPricesRouterBase } from "./index";
import { asUserWithScreenPermissions, seedUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、マスタの画面の権限を持つユーザーとして呼ぶ(cookie を付けた呼び出しは、その cookie のまま)
const productPricesRouter = asUserWithScreenPermissions(productPricesRouterBase, MASTER_SCREEN_RESOURCES);

/**
 * 2-2(エラー処理統一)前の現状挙動を固定するキャラクタリゼーションテスト。
 */

const db = drizzle(env.DB, { schema });
const logDb = drizzle(env.DB_LOG, { schema: logSchema });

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
  await db.delete(schema.itemPrices);
  await db.delete(schema.itemStructures);
  await db.delete(schema.itemAttachments);
  await db.delete(schema.items);
  await db.delete(schema.units);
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
  const _res = await productPricesRouter.request(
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
  it("存在しない品目コードは400・固定メッセージを返す", async () => {
    const res = await postJson("/register", {
      itemId: "NOPE",
      priceType: "SALES",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "品目コード [NOPE] は存在しません",
    });
  });

  it("取引停止中の品目は400・品名入りメッセージを返す", async () => {
    await seedItem("ITEM-A", "temporary");
    const res = await postJson("/register", {
      itemId: "ITEM-A",
      priceType: "SALES",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "品目「品目ITEM-A」は取引停止または審査中です",
    });
  });

  it("partnerId未指定の新規登録は200・標準単価メッセージを返す(即active)", async () => {
    await seedItem("ITEM-A");
    const res = await postJson("/register", {
      itemId: "ITEM-A",
      priceType: "SALES",
      unitPrice: 100,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      id: expect.any(String),
      message: "標準単価設定を新規登録しました",
    });
  });

  // 💡 以前はpartnerId指定の有無だけで初期status(temporary/active)を決めていたが、
  // 承認機能展開(残り6マスタ)により他マスタと同じ「会社設定のワークフロー有効フラグに従う」
  // 方式に統一した。COMPANY_SETTINGSが未設定(このテスト環境の既定)の間はOFF相当として扱われ、
  // partnerId指定の有無に関わらずactiveで新規登録される。
  it("partnerId指定の新規登録も、ワークフロー未設定環境ではactiveで新規登録される", async () => {
    await seedItem("ITEM-A");
    const now = new Date();
    await db.insert(schema.partners).values({
      id: "P-1",
      name: "取引先1",
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
    const res = await postJson("/register", {
      itemId: "ITEM-A",
      priceType: "SALES",
      partnerId: "P-1",
      unitPrice: 200,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      id: expect.any(String),
      message: "標準単価設定を新規登録しました",
    });

        const ctx = createExecutionContext();
    const listRes = await productPricesRouter.request(
      "/?itemId=ITEM-A&partnerId=P-1",
      {},
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    const list = (await listRes.json()) as Array<{ status: string }>;
    expect(list[0].status).toBe("active");
  });

  it("既存レコードへの再登録は200・更新メッセージを返す", async () => {
    await seedItem("ITEM-A");
    await postJson("/register", {
      itemId: "ITEM-A",
      priceType: "SALES",
      unitPrice: 100,
    });
    const res = await postJson("/register", {
      itemId: "ITEM-A",
      priceType: "SALES",
      unitPrice: 150,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      id: expect.any(String),
      message: "標準単価設定を更新しました",
    });
  });
});

describe("DELETE /:id", () => {
  it("suspended状態でない単価設定は削除拒否(400)される", async () => {
    await seedItem("ITEM-A");
    await postJson("/register", {
      itemId: "ITEM-A",
      priceType: "SALES",
      unitPrice: 100,
    });
        const ctx = createExecutionContext();
    const listRes = await productPricesRouter.request(
      "/?itemId=ITEM-A",
      {},
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    const list = (await listRes.json()) as Array<{ id: string }>;
    const targetId = list[0].id;

        const ctx2 = createExecutionContext();
    const res = await productPricesRouter.request(
      `/${targetId}`,
      { method: "DELETE" },
      env, ctx2
    );
    await waitOnExecutionContext(ctx2);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "削除拒否: 無効化状態の単価設定のみ物理削除できます",
    });
  });

  it("suspended状態にしてから削除すると200・固定メッセージを返す", async () => {
    await seedItem("ITEM-A");
    await postJson("/register", {
      itemId: "ITEM-A",
      priceType: "SALES",
      unitPrice: 100,
    });
        const ctx = createExecutionContext();
    const listRes = await productPricesRouter.request(
      "/?itemId=ITEM-A",
      {},
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    const list = (await listRes.json()) as Array<{ id: string }>;
    const targetId = list[0].id;

    await postJson("/register", {
      id: targetId,
      itemId: "ITEM-A",
      priceType: "SALES",
      unitPrice: 100,
      status: "suspended",
    });

        const ctx2 = createExecutionContext();
    const res = await productPricesRouter.request(
      `/${targetId}`,
      { method: "DELETE" },
      env, ctx2
    );
    await waitOnExecutionContext(ctx2);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, message: "単価設定を削除しました" });
  });

  it("存在しないIDの削除は404を返す", async () => {
        const ctx = createExecutionContext();
    const res = await productPricesRouter.request(
      "/NOPE",
      { method: "DELETE" },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(404);
  });
});

describe("POST /:id/suspend", () => {
  // 権限のテストで作ったユーザーの割り当て(userRoles)を消す。消さないと、次のテストの users の削除が外部キーで失敗する
  afterEach(async () => {
    await db.delete(schema.userRoles);
  });

  // 単価設定を1件登録し、そのIDを返す(登録の初期状態は会社設定しだい)
  async function seedPrice(itemId: string) {
    await seedItem(itemId);
    await postJson("/register", { itemId, priceType: "SALES", unitPrice: 100 });
    const [row] = await db.select().from(schema.itemPrices).where(eq(schema.itemPrices.itemId, itemId));
    return row;
  }

  it("存在しないIDの無効化は404・固定メッセージを返す", async () => {
    const ctx = createExecutionContext();
    const res = await productPricesRouter.request("/NOPE/suspend", { method: "POST" }, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toEqual({ success: false, message: "対象の単価設定が存在しません" });
  });

  it("無効化は200・固定メッセージを返し、状態を suspended にする", async () => {
    const row = await seedPrice("ITEM-A");
    const ctx = createExecutionContext();
    const res = await productPricesRouter.request(`/${row.id}/suspend`, { method: "POST" }, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, message: "単価設定を無効化しました" });

    const [after] = await db.select().from(schema.itemPrices).where(eq(schema.itemPrices.id, row.id));
    expect(after.status).toBe("suspended");
  });

  it("無効化すると、監査ログに SUSPEND_PRODUCT_PRICE を記録する", async () => {
    await logDb.delete(logSchema.auditLogs);
    const row = await seedPrice("ITEM-A");
    const ctx = createExecutionContext();
    await productPricesRouter.request(`/${row.id}/suspend`, { method: "POST" }, env, ctx);
    await waitOnExecutionContext(ctx);

    const logs = await logDb.select().from(logSchema.auditLogs);
    const entry = logs.find((l) => l.action === "SUSPEND_PRODUCT_PRICE");
    expect(entry).toBeDefined();
    expect(entry?.tableName).toBe("master_prices");
    expect(entry?.recordId).toBe(row.id);
    expect(JSON.parse(entry?.newValues ?? "{}")).toEqual({ id: row.id, status: "suspended" });
  });

  it("削除の権限が無い(登録・更新だけの)ユーザーは403で、状態を変えない", async () => {
    const row = await seedPrice("ITEM-A");
    const cookie = await seedUserWithScreenPermissions("suspend-no-delete", [
      "master_prices:read",
      "master_prices:create",
      "master_prices:update",
    ]);
    const ctx = createExecutionContext();
    const res = await productPricesRouterBase.request(
      `/${row.id}/suspend`,
      { method: "POST", headers: { Cookie: cookie } },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(403);

    const [after] = await db.select().from(schema.itemPrices).where(eq(schema.itemPrices.id, row.id));
    expect(after.status).toBe(row.status);
  });

  it("削除の権限だけのユーザーは200で無効化できる", async () => {
    const row = await seedPrice("ITEM-A");
    const cookie = await seedUserWithScreenPermissions("suspend-delete-only", ["master_prices:delete"]);
    const ctx = createExecutionContext();
    const res = await productPricesRouterBase.request(
      `/${row.id}/suspend`,
      { method: "POST", headers: { Cookie: cookie } },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
  });
});

describe("PUT /:id", () => {
  afterEach(async () => {
    await db.delete(schema.userRoles);
  });

  // 単価設定を1件登録し、その行を返す(登録の初期状態は会社設定しだい)
  async function seedPrice(itemId: string) {
    await seedItem(itemId);
    await postJson("/register", { itemId, priceType: "SALES", unitPrice: 100 });
    const [row] = await db.select().from(schema.itemPrices).where(eq(schema.itemPrices.itemId, itemId));
    return row;
  }

  function putPrice(path: string, body: unknown, cookie?: string) {
    const ctx = createExecutionContext();
    // cookie 無し(呼び出し側の既定の権限)は画面の権限を付けたルーター、cookie 有りはその cookie のユーザーとして呼ぶ
    const router = cookie ? productPricesRouterBase : productPricesRouter;
    return { ctx, res: router.request(
      path,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
        body: JSON.stringify(body),
      },
      env,
      ctx,
    ) };
  }

  it("更新の権限だけのユーザーは200で、状態を temporary に更新する", async () => {
    const row = await seedPrice("ITEM-A");
    const cookie = await seedUserWithScreenPermissions("put-update-only", ["master_prices:update"]);
    const { ctx, res: pending } = putPrice(
      `/${row.id}`,
      { itemId: "ITEM-A", priceType: "SALES", unitPrice: 150, status: "temporary" },
      cookie,
    );
    const res = await pending;
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, message: "単価設定を更新しました" });

    const [after] = await db.select().from(schema.itemPrices).where(eq(schema.itemPrices.id, row.id));
    expect(after.status).toBe("temporary");
    expect(after.unitPrice).toBe(150);
  });

  it("更新の権限が無い(登録・削除だけの)ユーザーは403で、状態を変えない", async () => {
    const row = await seedPrice("ITEM-A");
    const cookie = await seedUserWithScreenPermissions("put-no-update", [
      "master_prices:read",
      "master_prices:create",
      "master_prices:delete",
    ]);
    const { ctx, res: pending } = putPrice(
      `/${row.id}`,
      { itemId: "ITEM-A", priceType: "SALES", unitPrice: 150, status: "temporary" },
      cookie,
    );
    const res = await pending;
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(403);

    const [after] = await db.select().from(schema.itemPrices).where(eq(schema.itemPrices.id, row.id));
    expect(after.status).toBe(row.status);
    expect(after.unitPrice).toBe(row.unitPrice);
  });

  it("存在しないIDの更新は404・固定メッセージを返す", async () => {
    const { ctx, res: pending } = putPrice("/NOPE", { itemId: "ITEM-A", priceType: "SALES" });
    const res = await pending;
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toEqual({ success: false, message: "対象の単価設定が存在しません" });
  });

  it("path の id を使い、body の id は無視する", async () => {
    const row = await seedPrice("ITEM-A");
    const { ctx, res: pending } = putPrice(`/${row.id}`, {
      id: "OTHER-ID",
      itemId: "ITEM-A",
      priceType: "SALES",
      unitPrice: 120,
      status: "temporary",
    });
    const res = await pending;
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const [after] = await db.select().from(schema.itemPrices).where(eq(schema.itemPrices.id, row.id));
    expect(after.unitPrice).toBe(120);
    expect(after.status).toBe("temporary");
  });

  it("status を省略した時は、現在の状態を残す", async () => {
    const row = await seedPrice("ITEM-A");
    const { ctx, res: pending } = putPrice(`/${row.id}`, { itemId: "ITEM-A", priceType: "SALES", unitPrice: 130 });
    const res = await pending;
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const [after] = await db.select().from(schema.itemPrices).where(eq(schema.itemPrices.id, row.id));
    expect(after.status).toBe(row.status);
    expect(after.unitPrice).toBe(130);
  });

  it("更新すると、監査ログに UPDATE_PRODUCT_PRICE を記録する", async () => {
    await logDb.delete(logSchema.auditLogs);
    const row = await seedPrice("ITEM-A");
    const { ctx, res: pending } = putPrice(`/${row.id}`, {
      itemId: "ITEM-A",
      priceType: "SALES",
      unitPrice: 140,
      status: "temporary",
    });
    await pending;
    await waitOnExecutionContext(ctx);

    const logs = await logDb.select().from(logSchema.auditLogs);
    const entry = logs.find((l) => l.action === "UPDATE_PRODUCT_PRICE");
    expect(entry).toBeDefined();
    expect(entry?.tableName).toBe("master_prices");
    expect(entry?.recordId).toBe(row.id);
    expect(JSON.parse(entry?.newValues ?? "{}")).toMatchObject({ id: row.id, unitPrice: 140, status: "temporary" });
  });

  // POST /register の既存行の更新と同じく、品目が存在しない・無効な品目(取引停止・審査中)の時は書かない
  it("存在しない品目の単価は400・固定メッセージを返し、状態を変えない", async () => {
    const row = await seedPrice("ITEM-A");
    const { ctx, res: pending } = putPrice(`/${row.id}`, { itemId: "NO-ITEM", priceType: "SALES", unitPrice: 150 });
    const res = await pending;
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({ success: false, message: "品目コード [NO-ITEM] は存在しません" });

    const [after] = await db.select().from(schema.itemPrices).where(eq(schema.itemPrices.id, row.id));
    expect(after.unitPrice).toBe(row.unitPrice);
  });

  it("取引停止中の品目の単価は400・品名入りメッセージを返し、状態を変えない", async () => {
    const row = await seedPrice("ITEM-A");
    await seedItem("ITEM-S", "suspended");
    const { ctx, res: pending } = putPrice(`/${row.id}`, { itemId: "ITEM-S", priceType: "SALES", unitPrice: 150, status: "temporary" });
    const res = await pending;
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({ success: false, message: "品目「品目ITEM-S」は取引停止または審査中です" });

    const [after] = await db.select().from(schema.itemPrices).where(eq(schema.itemPrices.id, row.id));
    expect(after.unitPrice).toBe(row.unitPrice);
    expect(after.status).toBe(row.status);
  });
});

describe("GET / (マスタ管理モード)", () => {
  it("page/limit未指定時は配列をそのまま返す", async () => {
    await seedItem("ITEM-A");
    await postJson("/register", { itemId: "ITEM-A", priceType: "SALES", unitPrice: 100 });
        const ctx = createExecutionContext();
    const res = await productPricesRouter.request("/", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ itemId: string }>;
    expect(body.some((p) => p.itemId === "ITEM-A")).toBe(true);
  });

  it("quantity指定(計算モード)時はpage/limitがあっても配列のまま返す", async () => {
    await seedItem("ITEM-A");
    await postJson("/register", { itemId: "ITEM-A", priceType: "SALES", unitPrice: 100 });
        const ctx = createExecutionContext();
    const res = await productPricesRouter.request(
      "/?quantity=1&page=1&limit=1",
      {},
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });

  it("page/limit指定時は既存の検索条件を維持したまま{data,pagination}形式で返す", async () => {
    await seedItem("ITEM-A");
    await postJson("/register", {
      itemId: "ITEM-A",
      priceType: "SALES",
      minQuantity: 0,
      unitPrice: 100,
    });
    await postJson("/register", {
      itemId: "ITEM-A",
      priceType: "SALES",
      minQuantity: 10,
      unitPrice: 90,
    });
        const ctx = createExecutionContext();
    const res = await productPricesRouter.request(
      "/?itemId=ITEM-A&page=1&limit=1",
      {},
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: Array<{ itemId: string }>;
      pagination: { page: number; limit: number; total: number; totalPages: number };
    };
    expect(body.data).toHaveLength(1);
    expect(body.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
  });

  it("page/limitを重複指定(配列)しても400にならず、従来どおり{data,pagination}形式で返す", async () => {
    await seedItem("ITEM-A");
    await postJson("/register", { itemId: "ITEM-A", priceType: "SALES", unitPrice: 100 });
    const ctx = createExecutionContext();
    const res = await productPricesRouter.request("/?page=1&page=2", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: unknown[]; pagination: unknown };
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.pagination).toBeDefined();
  });
});

// TSK-023: 承認機能が有効な間の CSV 取込は、すべての行を仮登録で書く(取引先なしの標準単価も)。既存の単価は、仮登録で承認申請中でない行だけ上書きできる
describe("TSK-023: POST /bulk-register (承認機能が有効な間)", () => {
  const HEADER = "id,itemId,priceType,partnerId,minQuantity,unitPrice,unitCode,status";

  afterEach(async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
    await db.delete(schema.masterApprovalRequests);
  });

  async function bulk(csv: string) {
    const formData = new FormData();
    formData.append("file", new File([csv], "product_prices.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await productPricesRouter.request("/bulk-register", { method: "POST", body: formData }, env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }
  async function findPrice(id: string) {
    return (await db.select().from(schema.itemPrices)).find((r) => r.id === id);
  }
  const approvalOn = () => env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_product_price_approval_enabled: true }));

  it("新規の標準単価も CSV の状態(active)を無視して仮登録で取り込み、仮登録の完了メッセージを返す", async () => {
    await seedItem("ITEM-A");
    await approvalOn();

    const res = await bulk([HEADER, "PRC-S-ITEM-A,ITEM-A,SALES,,0,100,PCS,active"].join("\n"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      message: "承認機能が有効なため、1件を仮登録で取り込みました。画面から承認を申請してください。",
    });
    expect(await findPrice("PRC-S-ITEM-A")).toMatchObject({ status: "temporary", unitPrice: 100 });
  });

  it("既存の仮登録の単価は、承認申請中でなければ上書きできる(状態は仮登録のまま)", async () => {
    await seedItem("ITEM-A");
    await bulk([HEADER, "PRC-S-ITEM-A,ITEM-A,SALES,,0,100,PCS,"].join("\n")); // 承認機能が無効の間に登録する(有効 = active)
    await db.update(schema.itemPrices).set({ status: "temporary" }).where(eq(schema.itemPrices.id, "PRC-S-ITEM-A"));
    await approvalOn();

    const res = await bulk([HEADER, "PRC-S-ITEM-A,ITEM-A,SALES,,0,200,PCS,"].join("\n"));

    expect(res.status).toBe(200);
    expect(await findPrice("PRC-S-ITEM-A")).toMatchObject({ unitPrice: 200, status: "temporary" });
  });

  it("既存の有効な単価があれば400で、同じCSVの他の行も書かない(行番号付きの文言)", async () => {
    await seedItem("ITEM-A");
    await seedItem("ITEM-B");
    await bulk([HEADER, "PRC-S-ITEM-A,ITEM-A,SALES,,0,100,PCS,"].join("\n")); // 承認機能が無効の間に登録する(標準単価は有効)
    await approvalOn();

    const res = await bulk([HEADER, "PRC-S-ITEM-B,ITEM-B,SALES,,0,300,PCS,", "PRC-S-ITEM-A,ITEM-A,SALES,,0,200,PCS,"].join("\n"));

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("3行目: 単価「PRC-S-ITEM-A」は有効のため、承認機能が有効な間は CSV で上書きできません");
    expect(await findPrice("PRC-S-ITEM-B")).toBeUndefined();
    expect(await findPrice("PRC-S-ITEM-A")).toMatchObject({ unitPrice: 100 });
  });

  it("仮登録の単価でも承認申請中(PENDING)なら400で、書かない", async () => {
    await seedItem("ITEM-A");
    await bulk([HEADER, "PRC-S-ITEM-A,ITEM-A,SALES,,0,100,PCS,"].join("\n"));
    await db.update(schema.itemPrices).set({ status: "temporary" }).where(eq(schema.itemPrices.id, "PRC-S-ITEM-A"));
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-prices-pending",
      targetType: "master_prices",
      targetId: "PRC-S-ITEM-A",
      requestType: "REGISTER",
      status: "PENDING",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });
    await approvalOn();

    const res = await bulk([HEADER, "PRC-S-ITEM-A,ITEM-A,SALES,,0,200,PCS,"].join("\n"));

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("2行目: 単価「PRC-S-ITEM-A」は承認申請中のため、CSV で上書きできません");
    expect(await findPrice("PRC-S-ITEM-A")).toMatchObject({ unitPrice: 100 });
  });

  it("承認済みの申請(承認された登録・変更・停止・削除)があれば、仮登録でも400で、書かない", async () => {
    await seedItem("ITEM-A");
    await bulk([HEADER, "PRC-S-ITEM-A,ITEM-A,SALES,,0,100,PCS,"].join("\n"));
    await db.update(schema.itemPrices).set({ status: "temporary" }).where(eq(schema.itemPrices.id, "PRC-S-ITEM-A"));
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-prices-pending-approved",
      targetType: "master_prices",
      targetId: "PRC-S-ITEM-A",
      requestType: "UPDATE",
      status: "APPROVED",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });
    await approvalOn();

    const res = await bulk([HEADER, "PRC-S-ITEM-A,ITEM-A,SALES,,0,200,PCS,"].join("\n"));

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("2行目: 単価「PRC-S-ITEM-A」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません");
    expect(await findPrice("PRC-S-ITEM-A")).toMatchObject({ unitPrice: 100 });
  });

  it("差戻しの新規申請だけの仮登録は、承認申請中でなければ上書きできる", async () => {
    await seedItem("ITEM-A");
    await bulk([HEADER, "PRC-S-ITEM-A,ITEM-A,SALES,,0,100,PCS,"].join("\n"));
    await db.update(schema.itemPrices).set({ status: "temporary" }).where(eq(schema.itemPrices.id, "PRC-S-ITEM-A"));
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-prices-pending-remanded",
      targetType: "master_prices",
      targetId: "PRC-S-ITEM-A",
      requestType: "REGISTER",
      status: "REMANDED",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });
    await approvalOn();

    const res = await bulk([HEADER, "PRC-S-ITEM-A,ITEM-A,SALES,,0,200,PCS,"].join("\n"));

    expect(res.status).toBe(200);
    expect(await findPrice("PRC-S-ITEM-A")).toMatchObject({ unitPrice: 200 });
  });
});
