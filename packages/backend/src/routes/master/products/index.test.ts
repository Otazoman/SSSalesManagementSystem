import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { productsRouter as productsRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、マスタの画面の権限を持つユーザーとして呼ぶ(cookie を付けた呼び出しは、その cookie のまま)
const productsRouter = asUserWithScreenPermissions(productsRouterBase, MASTER_SCREEN_RESOURCES);

/**
 * 2-2(エラー処理統一)前の現状挙動を固定するキャラクタリゼーションテスト。
 */

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  // items を参照する他テーブル(他テストファイルの残留データを含む)を先に削除する
  await db.delete(schema.stocks);
  await db.delete(schema.itemPrices);
  await db.delete(schema.itemStructures);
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
    code: "pcs",
    name: "個",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

async function postJson(path: string, body: unknown, method = "POST") {
    const ctx = createExecutionContext();
  const _res = await productsRouter.request(
    path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    env, ctx
  );
  await waitOnExecutionContext(ctx);
  return _res;
}

describe("POST /register", () => {
  it("正常登録は200・品目名入りメッセージを返す", async () => {
    const res = await postJson("/register", { id: "ITEM-A", name: "品目A" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "品目「品目A」を登録しました",
      id: "ITEM-A",
    });
  });

  it("コード未入力の場合、master_code_formatsの設定(既定PRD+4桁)に基づき自動採番される", async () => {
    const res = await postJson("/register", { name: "品目B" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    expect(body.id).toMatch(/^PRD-\d{4}$/);
  });

  it("重複IDの登録は400・固定メッセージを返す", async () => {
    await postJson("/register", { id: "ITEM-A", name: "品目A" });
    const res = await postJson("/register", { id: "ITEM-A", name: "品目A2" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "品目コード「ITEM-A」は既に登録されています",
    });
  });
});

describe("PUT /:id", () => {
  it("存在しないIDの更新は404・固定メッセージを返す", async () => {
    const res = await postJson(
      "/NOPE",
      { name: "品目A", status: "active" },
      "PUT",
    );
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "対象レコードが見つかりません",
    });
  });

  it("存在するIDの更新は200・固定メッセージを返す", async () => {
    await postJson("/register", { id: "ITEM-A", name: "品目A" });
    const res = await postJson(
      "/ITEM-A",
      { name: "品目A改", status: "active" },
      "PUT",
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "品目データを更新しました",
    });
  });
});

describe("POST /:id/suspend", () => {
  it("停止処理は200・固定メッセージを返す", async () => {
    await postJson("/register", { id: "ITEM-A", name: "品目A" });
        const ctx = createExecutionContext();
    const res = await productsRouter.request(
      "/ITEM-A/suspend",
      { method: "POST" },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "該当品目を一時停止しました",
    });
  });
});

describe("DELETE /:id", () => {
  it("存在しないIDの削除は404・固定メッセージを返す", async () => {
        const ctx = createExecutionContext();
    const res = await productsRouter.request(
      "/NOPE",
      { method: "DELETE" },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "対象の品目が見つかりません",
    });
  });

  it("存在するIDの削除は200・固定メッセージを返す(itemPricesを持たない品目)", async () => {
    // POST /register は必ずitemPricesを自動生成するため、価格レコードを持たない商品を
    // 直接DBへ投入してdeleteProductの本来の成功パスを検証する(削除ガードのためsuspended必須)
    const now = new Date();
    await db.insert(schema.items).values({
      id: "ITEM-A",
      name: "品目A",
      baseUnitCode: "pcs",
      status: "suspended",
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });

        const ctx = createExecutionContext();
    const res = await productsRouter.request(
      "/ITEM-A",
      { method: "DELETE" },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "品目を完全に削除しました(R2ファイルも自動消去)",
    });
  });

  it("POST /registerで作成した品目(itemPrices自動生成込み)も削除できる", async () => {
    // createProduct()は標準売単価・仕入単価のitemPricesを無条件に2件自動生成する。
    // 以前はdeleteProduct()がitemPricesを削除せずFK制約違反で常に500になるバグがあったが、
    // itemPricesも合わせて削除するよう修正済み。削除ガードのため一度suspendedにしてから削除する。
    await postJson("/register", { id: "ITEM-A", name: "品目A" });
    await postJson("/ITEM-A", { name: "品目A", status: "suspended" }, "PUT");
        const ctx = createExecutionContext();
    const res = await productsRouter.request(
      "/ITEM-A",
      { method: "DELETE" },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "品目を完全に削除しました(R2ファイルも自動消去)",
    });
  });

  it("suspended状態でない品目は削除拒否(400)される", async () => {
    await postJson("/register", { id: "ITEM-A", name: "品目A" });
        const ctx = createExecutionContext();
    const res = await productsRouter.request(
      "/ITEM-A",
      { method: "DELETE" },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "削除拒否: 無効化状態の品目のみ物理削除できます",
    });
  });
});

describe("POST /bulk-register", () => {
  async function postCsvJson(csvData: string) {
        const ctx = createExecutionContext();
    const _res = await productsRouter.request(
      "/bulk-register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvData }),
      },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    return _res;
  }

  it("空データは400・固定メッセージを返す", async () => {
    const res = await postCsvJson("");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "CSVデータが空か不正です",
    });
  });

  it("データ行が無い場合は400・固定メッセージを返す", async () => {
    const res = await postCsvJson("id,name");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "CSVにデータ行が含まれていません",
    });
  });

  it("必須列(id,name)が無い場合は400・固定メッセージを返す", async () => {
    const res = await postCsvJson("foo,bar\n1,2");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "CSVに必要な列(id, name)がありません",
    });
  });

  it("存在しないbaseUnitCodeを指定した行は、行番号つきの案内で400・何も書かない(TSK-029: 書く前に確かめる)", async () => {
    const res = await postCsvJson(
      "id,name,baseUnitCode,taxCategoryCode\nITEM-X,品目X,NOPEUNIT,TAX_10",
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "2行目: 基本単位「NOPEUNIT」は登録されていません",
    });
    expect(await db.select().from(schema.items)).toHaveLength(0);
  });

  it("正常なCSVは200・件数入りメッセージを返す", async () => {
    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A,pcs,TAX_10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "CSVから 1 件の品目データを同期(更新)しました",
    });
  });
});

describe("POST /bulk-register の状態の列(承認 OFF)", () => {
  async function postCsvJson(csvData: string) {
    const ctx = createExecutionContext();
    const res = await productsRouter.request(
      "/bulk-register",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csvData }) },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return res;
  }
  async function insertItem(id: string, name: string, status: string) {
    const now = new Date();
    await db.insert(schema.items).values({
      id,
      name,
      isPurchased: true,
      isSales: true,
      isService: false,
      baseUnitCode: "pcs",
      taxCategoryCode: "TAX_10",
      status,
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
  }
  async function findItem(id: string) {
    return (await db.select().from(schema.items)).find((r) => r.id === id);
  }

  it("状態の列が不正な行があれば、行番号付きの誤りで400。ほかの行も書かない", async () => {
    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode,status\nITEM-A,品目A,pcs,TAX_10,active\nITEM-B,品目B,pcs,TAX_10,bogus\nITEM-C,品目C,pcs,TAX_10,ACTIVE2");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: [
        "3行目: ステータスは active・temporary・suspended のいずれかを指定してください",
        "4行目: ステータスは active・temporary・suspended のいずれかを指定してください",
      ].join("\n"),
    });
    expect(await findItem("ITEM-A")).toBeUndefined();
  });

  it("状態の列の値(前後の空白・大文字小文字は無視)を、新規・既存の両方に反映する", async () => {
    await insertItem("ITEM-A", "品目A", "active");

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode,status\nITEM-N,新品目,pcs,TAX_10, Suspended \nITEM-A,品目A改,pcs,TAX_10,temporary");

    expect(res.status).toBe(200);
    expect(await findItem("ITEM-N")).toMatchObject({ name: "新品目", status: "suspended" });
    expect(await findItem("ITEM-A")).toMatchObject({ name: "品目A改", status: "temporary" });
  });

  it("状態の列が空欄の行は、新規は有効(active)、既存は今の状態のまま", async () => {
    await insertItem("ITEM-S", "品目S", "suspended");

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode,status\nITEM-N,新品目,pcs,TAX_10,\nITEM-S,品目S改,pcs,TAX_10,");

    expect(res.status).toBe(200);
    expect(await findItem("ITEM-N")).toMatchObject({ status: "active" });
    expect(await findItem("ITEM-S")).toMatchObject({ name: "品目S改", status: "suspended" });
  });
});

describe("GET /", () => {
  it("page/limit未指定時は配列をそのまま返す", async () => {
    await postJson("/register", { id: "ITEM-A", name: "品目A" });
        const ctx = createExecutionContext();
    const res = await productsRouter.request("/", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ id: string; attachments: unknown[] }>;
    expect(body.some((p) => p.id === "ITEM-A")).toBe(true);
    expect(body[0]).toHaveProperty("attachments");
  });

  it("page/limit指定時は既存の検索条件を維持したまま{data,pagination}形式で返す", async () => {
    await postJson("/register", { id: "ITEM-A", name: "品目A" });
    await postJson("/register", { id: "ITEM-B", name: "品目B" });
        const ctx = createExecutionContext();
    const res = await productsRouter.request("/?page=1&limit=1", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: Array<{ id: string }>;
      pagination: { page: number; limit: number; total: number; totalPages: number };
    };
    expect(body.data).toHaveLength(1);
    expect(body.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
  });

  it("page/limitを重複指定(配列)しても400にならず、従来どおり{data,pagination}形式で返す", async () => {
    await postJson("/register", { id: "ITEM-A", name: "品目A" });
    const ctx = createExecutionContext();
    const res = await productsRouter.request("/?page=1&page=2", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: unknown[]; pagination: unknown };
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.pagination).toBeDefined();
  });
});

describe("PUT /:id の status(3つの値だけ受け付ける)", () => {
  const STATUS_MESSAGE = "ステータスは active・temporary・suspended のいずれかを指定してください";

  async function putProduct(body: unknown) {
    const ctx = createExecutionContext();
    const res = await productsRouter.request(
      "/ITEM-A",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    return res;
  }

  it.each(["active", "temporary", "suspended"])("status=%s は200で更新できる", async (status) => {
    await postJson("/register", { id: "ITEM-A", name: "品目A" });
    const res = await putProduct({ name: "品目A改", status });
    expect(res.status).toBe(200);
    const rows = await db.select().from(schema.items);
    expect(rows[0]).toMatchObject({ name: "品目A改", status });
  });

  it("3つ以外の status は400・validation のメッセージを返し、品目は変わらない", async () => {
    await postJson("/register", { id: "ITEM-A", name: "品目A" });
    const res = await putProduct({ name: "品目A改", status: "deleted" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, message: STATUS_MESSAGE });
    const rows = await db.select().from(schema.items);
    expect(rows[0]).toMatchObject({ name: "品目A", status: "active" });
  });
});

// TSK-023: 承認機能が有効な間の CSV 取込は、新規の品目を仮登録で書く。既存の品目は、仮登録で承認申請中でない行だけ上書きできる
describe("TSK-023: POST /bulk-register (承認機能が有効な間)", () => {
  afterEach(async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
    await db.delete(schema.masterApprovalRequests);
  });

  async function postCsvJson(csvData: string) {
    const ctx = createExecutionContext();
    const res = await productsRouter.request(
      "/bulk-register",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csvData }) },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return res;
  }
  async function insertItem(id: string, name: string, status: string) {
    const now = new Date();
    await db.insert(schema.items).values({
      id,
      name,
      isPurchased: true,
      isSales: true,
      isService: false,
      baseUnitCode: "pcs",
      taxCategoryCode: "TAX_10",
      status,
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
  }
  async function findItem(id: string) {
    return (await db.select().from(schema.items)).find((r) => r.id === id);
  }

  it("新規は CSV に状態の列が無くても仮登録で取り込み、仮登録の完了メッセージを返す", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_product_approval_enabled: true }));

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-N,新品目,pcs,TAX_10");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      message: "承認機能が有効なため、1件を仮登録で取り込みました。画面から承認を申請してください。",
    });
    expect((await findItem("ITEM-N"))?.status).toBe("temporary");
  });

  it("既存の仮登録の品目は、承認申請中でなければ上書きできる(状態は仮登録のまま)", async () => {
    await insertItem("ITEM-A", "品目A", "temporary");
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_product_approval_enabled: true }));

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A改,pcs,TAX_10");

    expect(res.status).toBe(200);
    expect(await findItem("ITEM-A")).toMatchObject({ name: "品目A改", status: "temporary" });
  });

  it("既存の有効な品目があれば400で、同じCSVの他の行も書かない(行番号付きの文言)", async () => {
    await insertItem("ITEM-A", "品目A", "active");
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_product_approval_enabled: true }));

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-N,新品目,pcs,TAX_10\nITEM-A,品目A改,pcs,TAX_10");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "3行目: 品目コード「ITEM-A」は有効のため、承認機能が有効な間は CSV で上書きできません",
    });
    expect(await findItem("ITEM-N")).toBeUndefined();
    expect((await findItem("ITEM-A"))?.name).toBe("品目A");
  });

  it("仮登録の品目でも承認申請中(PENDING)なら400で、書かない", async () => {
    await insertItem("ITEM-A", "品目A", "temporary");
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-products-pending",
      targetType: "master_products",
      targetId: "ITEM-A",
      requestType: "REGISTER",
      status: "PENDING",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_product_approval_enabled: true }));

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A改,pcs,TAX_10");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "2行目: 品目コード「ITEM-A」は承認申請中のため、CSV で上書きできません",
    });
    expect((await findItem("ITEM-A"))?.name).toBe("品目A");
  });

  it("承認済みの申請(承認された登録・変更・停止・削除)があれば、仮登録でも400で、書かない", async () => {
    await insertItem("ITEM-A", "品目A", "temporary");
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-products-pending-approved",
      targetType: "master_products",
      targetId: "ITEM-A",
      requestType: "UPDATE",
      status: "APPROVED",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_product_approval_enabled: true }));

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A改,pcs,TAX_10");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "2行目: 品目コード「ITEM-A」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません",
    });
    expect((await findItem("ITEM-A"))?.name).toBe("品目A");
  });

  it("差戻しの新規申請だけの仮登録は、承認申請中でなければ上書きできる", async () => {
    await insertItem("ITEM-A", "品目A", "temporary");
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-products-pending-remanded",
      targetType: "master_products",
      targetId: "ITEM-A",
      requestType: "REGISTER",
      status: "REMANDED",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_product_approval_enabled: true }));

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A改,pcs,TAX_10");

    expect(res.status).toBe(200);
    expect((await findItem("ITEM-A"))?.name).toBe("品目A改");
  });

  it("承認 ON の間は、CSV の状態の列が active・suspended でも新規は仮登録で書く(状態の列が不正なら400)", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_product_approval_enabled: true }));

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode,status\nITEM-N,新品目,pcs,TAX_10,active");
    expect(res.status).toBe(200);
    expect((await findItem("ITEM-N"))?.status).toBe("temporary");

    const bad = await postCsvJson("id,name,baseUnitCode,taxCategoryCode,status\nITEM-M,新品目,pcs,TAX_10,bogus");
    expect(bad.status).toBe(400);
    expect(await findItem("ITEM-M")).toBeUndefined();
  });
});

// TSK-029: 税区分・基本単位は必須で登録済みのコードだけ。標準単価は空なら既存の単価を変えず、数字でなければ誤り。
// 誤りが1つでもあれば、1件も書き込まない(行番号つきの誤りを全部返す)
describe("TSK-029: POST /bulk-register の税区分・基本単位・標準単価", () => {
  afterEach(async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  });

  async function postCsvJson(csvData: string) {
    const ctx = createExecutionContext();
    const res = await productsRouter.request(
      "/bulk-register",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csvData }) },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return res;
  }
  async function insertItem(id: string, name: string, taxCategoryCode = "TAX_10", baseUnitCode = "pcs") {
    const now = new Date();
    await db.insert(schema.items).values({
      id,
      name,
      isPurchased: true,
      isSales: true,
      isService: false,
      baseUnitCode,
      taxCategoryCode,
      status: "active",
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
  }
  async function insertPrice(itemId: string, priceType: "SALES" | "PURCHASE", unitPrice: number) {
    const now = new Date();
    await db.insert(schema.itemPrices).values({
      id: `${priceType === "SALES" ? "PRC-S" : "PRC-P"}-${itemId}`,
      itemId,
      priceType,
      partnerId: null,
      unitPrice,
      unitCode: "pcs",
      status: "active",
      validFrom: now,
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
  }
  async function findItem(id: string) {
    return (await db.select().from(schema.items)).find((r) => r.id === id);
  }
  async function findPrice(itemId: string, priceType: "SALES" | "PURCHASE") {
    return (
      await db
        .select()
        .from(schema.itemPrices)
        .where(and(eq(schema.itemPrices.itemId, itemId), eq(schema.itemPrices.priceType, priceType)))
    )[0];
  }

  it("税区分が空の行は400・行番号つきの案内で、何も書かない", async () => {
    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A,pcs,");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "2行目: 消費税区分(taxCategoryCode)を入力してください",
    });
    expect(await findItem("ITEM-A")).toBeUndefined();
  });

  it("税区分の列が無いCSVは400(既定の TAX_10 は入れない)", async () => {
    const res = await postCsvJson("id,name,baseUnitCode\nITEM-A,品目A,pcs");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "2行目: 消費税区分(taxCategoryCode)を入力してください",
    });
    expect(await findItem("ITEM-A")).toBeUndefined();
  });

  it("税区分マスタに無いコードは400・行番号つきの案内で、何も書かない", async () => {
    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A,pcs,TAX_NOPE");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "2行目: 消費税区分「TAX_NOPE」は登録されていません",
    });
    expect(await findItem("ITEM-A")).toBeUndefined();
  });

  it("基本単位が空・列なしは400・行番号つきの案内を返す", async () => {
    const empty = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A,,TAX_10");
    expect(empty.status).toBe(400);
    expect(await empty.json()).toEqual({
      success: false,
      message: "2行目: 基本単位(baseUnitCode)を入力してください",
    });

    const noColumn = await postCsvJson("id,name,taxCategoryCode\nITEM-A,品目A,TAX_10");
    expect(noColumn.status).toBe(400);
    expect(await noColumn.json()).toEqual({
      success: false,
      message: "2行目: 基本単位(baseUnitCode)を入力してください",
    });
    expect(await findItem("ITEM-A")).toBeUndefined();
  });

  it("基本単位マスタに無いコードは400・行番号つきの案内を返す", async () => {
    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A,NOPEUNIT,TAX_10");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "2行目: 基本単位「NOPEUNIT」は登録されていません",
    });
  });

  it("複数行の誤り(税区分・基本単位・標準単価)は、行番号つきで全部並び、1件も書かない", async () => {
    const csv = [
      "id,name,baseUnitCode,taxCategoryCode,standardSalesPrice,standardPurchasePrice",
      "ITEM-A,品目A,,TAX_10,0,0",
      "ITEM-B,品目B,pcs,TAX_NOPE,abc,0",
      "ITEM-C,品目C,NOPEUNIT,TAX_10,0,-1",
      'ITEM-D,品目D,pcs,TAX_10,"1,000",0',
      "ITEM-E,品目E,pcs,TAX_10,100,200",
    ].join("\n");

    const res = await postCsvJson(csv);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: [
        "2行目: 基本単位(baseUnitCode)を入力してください",
        "3行目: 消費税区分「TAX_NOPE」は登録されていません",
        "3行目: 標準販売単価(standardSalesPrice)は0以上の数字で入力してください",
        "4行目: 基本単位「NOPEUNIT」は登録されていません",
        "4行目: 標準仕入単価(standardPurchasePrice)は0以上の数字で入力してください",
        "5行目: 標準販売単価(standardSalesPrice)は0以上の数字で入力してください",
      ].join("\n"),
    });
    expect(await db.select().from(schema.items)).toHaveLength(0);
  });

  it("誤りがある時は、同じCSVの正しい行も、既存の品目・単価も変えない", async () => {
    await insertItem("ITEM-A", "品目A");
    await insertPrice("ITEM-A", "SALES", 500);

    const res = await postCsvJson(
      "id,name,baseUnitCode,taxCategoryCode,standardSalesPrice\nITEM-A,品目A改,pcs,TAX_10,900\nITEM-N,新品目,pcs,TAX_NOPE,0",
    );

    expect(res.status).toBe(400);
    expect((await findItem("ITEM-A"))?.name).toBe("品目A");
    expect((await findPrice("ITEM-A", "SALES"))?.unitPrice).toBe(500);
    expect(await findItem("ITEM-N")).toBeUndefined();
  });

  it("標準単価の列が空欄の行は、既存の単価を変えない(新規は0円で作る)", async () => {
    await insertItem("ITEM-A", "品目A");
    await insertPrice("ITEM-A", "SALES", 500);
    await insertPrice("ITEM-A", "PURCHASE", 300);

    const res = await postCsvJson(
      "id,name,baseUnitCode,taxCategoryCode,standardSalesPrice,standardPurchasePrice\nITEM-A,品目A改,pcs,TAX_10,,\nITEM-N,新品目,pcs,TAX_10,,",
    );

    expect(res.status).toBe(200);
    expect((await findPrice("ITEM-A", "SALES"))?.unitPrice).toBe(500);
    expect((await findPrice("ITEM-A", "PURCHASE"))?.unitPrice).toBe(300);
    expect((await findPrice("ITEM-N", "SALES"))?.unitPrice).toBe(0);
    expect((await findPrice("ITEM-N", "PURCHASE"))?.unitPrice).toBe(0);
  });

  it("標準単価の列が無いCSVでも、既存の単価は変えない", async () => {
    await insertItem("ITEM-A", "品目A");
    await insertPrice("ITEM-A", "SALES", 500);

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A改,pcs,TAX_10");

    expect(res.status).toBe(200);
    expect((await findPrice("ITEM-A", "SALES"))?.unitPrice).toBe(500);
  });

  it.each([
    ["abc", "標準販売単価(standardSalesPrice)は0以上の数字で入力してください"],
    ["-1", "標準販売単価(standardSalesPrice)は0以上の数字で入力してください"],
    ["1,000", "標準販売単価(standardSalesPrice)は0以上の数字で入力してください"],
  ])("標準販売単価が「%s」の行は400・行番号つきの案内", async (value, message) => {
    // カンマを含む値は、CSV の引用符で囲んで渡す
    const cell = value.includes(",") ? `"${value}"` : value;
    const res = await postCsvJson(
      ["id,name,baseUnitCode,taxCategoryCode,standardSalesPrice", `ITEM-A,品目A,pcs,TAX_10,${cell}`].join("\n"),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, message: `2行目: ${message}` });
    expect(await findItem("ITEM-A")).toBeUndefined();
  });

  it("標準仕入単価が負の数の行は400・標準仕入単価の案内", async () => {
    const res = await postCsvJson(
      "id,name,baseUnitCode,taxCategoryCode,standardPurchasePrice\nITEM-A,品目A,pcs,TAX_10,-5",
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "2行目: 標準仕入単価(standardPurchasePrice)は0以上の数字で入力してください",
    });
  });

  it("軽減税率(TAX_8_REDUCED)の品目を再取込すると、税区分が更新される", async () => {
    await insertItem("ITEM-A", "品目A", "TAX_10");

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A,pcs,TAX_8_REDUCED");

    expect(res.status).toBe(200);
    expect((await findItem("ITEM-A"))?.taxCategoryCode).toBe("TAX_8_REDUCED");
  });

  it("基本単位だけを変えて標準単価を空にすると、単位だけ更新され、単価は残る", async () => {
    const now = new Date();
    await db.insert(schema.units).values({
      code: "KG",
      name: "キログラム",
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
    await insertItem("ITEM-A", "品目A");
    await insertPrice("ITEM-A", "SALES", 500);

    const res = await postCsvJson(
      "id,name,baseUnitCode,taxCategoryCode,standardSalesPrice\nITEM-A,品目A,KG,TAX_10,",
    );

    expect(res.status).toBe(200);
    expect((await findItem("ITEM-A"))?.baseUnitCode).toBe("KG");
    expect(await findPrice("ITEM-A", "SALES")).toMatchObject({ unitPrice: 500, unitCode: "KG" });
  });

  it("出力した CSV をそのまま再取込できる(値は変わらない)", async () => {
    await insertItem("ITEM-A", "品目A", "TAX_8_REDUCED");
    await insertPrice("ITEM-A", "SALES", 500);
    await insertPrice("ITEM-A", "PURCHASE", 300);
    await insertItem("ITEM-B", "品目B");

    const ctx = createExecutionContext();
    const exported = await productsRouter.request("/csv-download", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(exported.status).toBe(200);

    const res = await postCsvJson(await exported.text());

    expect(res.status).toBe(200);
    expect(await findItem("ITEM-A")).toMatchObject({ name: "品目A", taxCategoryCode: "TAX_8_REDUCED", baseUnitCode: "pcs" });
    expect(await findPrice("ITEM-A", "SALES")).toMatchObject({ unitPrice: 500 });
    expect(await findPrice("ITEM-A", "PURCHASE")).toMatchObject({ unitPrice: 300 });
    expect(await findPrice("ITEM-B", "SALES")).toMatchObject({ unitPrice: 0 });
  });

  it("承認機能が有効な間も、税区分が空なら400・行番号つきの案内で、何も書かない", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_product_approval_enabled: true }));

    const res = await postCsvJson("id,name,baseUnitCode,taxCategoryCode\nITEM-N,新品目,pcs,");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "2行目: 消費税区分(taxCategoryCode)を入力してください",
    });
    expect(await findItem("ITEM-N")).toBeUndefined();
  });
});
