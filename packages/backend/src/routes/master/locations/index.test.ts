import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { locationsRouter as locationsRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、マスタの画面の権限を持つユーザーとして呼ぶ(cookie を付けた呼び出しは、その cookie のまま)
const locationsRouter = asUserWithScreenPermissions(locationsRouterBase, MASTER_SCREEN_RESOURCES);

/**
 * 2-4(ページネーション適用)のキャラクタリゼーションテスト。
 * GET / のpage/limit未指定時・指定時の挙動のみを固定する。
 */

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
  await db.insert(schema.warehouses).values({
    id: "WH1",
    name: "倉庫1",
    email: null,
    status: "active",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

async function registerLocation(id: string, name: string) {
    const ctx = createExecutionContext();
  const _res = await locationsRouter.request(
    "/register",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, warehouseId: "WH1", name }),
    },
    env, ctx
  );
  await waitOnExecutionContext(ctx);
  return _res;
}

describe("GET /", () => {
  it("page/limit未指定時は配列をそのまま返す", async () => {
    await registerLocation("LOC1", "棚A");
        const ctx = createExecutionContext();
    const res = await locationsRouter.request("/", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ id: string }>;
    expect(body.some((l) => l.id === "LOC1")).toBe(true);
  });

  it("page/limit指定時は既存の検索条件を維持したまま{data,pagination}形式で返す", async () => {
    await registerLocation("LOC1", "棚A");
    await registerLocation("LOC2", "棚B");
        const ctx = createExecutionContext();
    const res = await locationsRouter.request(
      "/?warehouseId=WH1&page=1&limit=1",
      {},
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: Array<{ id: string }>;
      pagination: { page: number; limit: number; total: number; totalPages: number };
    };
    expect(body.data).toHaveLength(1);
    expect(body.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
  });
});

describe("DELETE /:id", () => {
  it("無効化前のロケーションの削除は400・固定メッセージを返す", async () => {
    await registerLocation("LOC1", "棚A");
        const ctx = createExecutionContext();
    const res = await locationsRouter.request(
      "/LOC1",
      { method: "DELETE" },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "削除拒否: 無効化状態のロケーションのみ物理削除できます",
    });
  });

  it("無効化済みのロケーションの削除は200・固定メッセージを返す", async () => {
    await registerLocation("LOC1", "棚A");
    const suspendCtx = createExecutionContext();
    await locationsRouter.request("/LOC1/suspend", { method: "POST" }, env, suspendCtx);
    await waitOnExecutionContext(suspendCtx);
        const ctx = createExecutionContext();
    const res = await locationsRouter.request(
      "/LOC1",
      { method: "DELETE" },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, message: "ロケーションを削除しました" });
  });
});

// D対応: locations CSV一括取込がstatus列を扱わず、常にDB既定値"temporary"のまま
// 登録されてしまい(GET /?status=activeが空になる)一覧・棚卸画面から抽出できなかった不具合の
// 再発防止。warehouses.service.tsのbulkRegisterCsvと同じ「status列は任意、無ければ"active"を補う」
// 方針で実装している
describe("POST /bulk-register (CSV)", () => {
  async function importCsv(csvText: string) {
    const formData = new FormData();
    formData.append("file", new File([csvText], "locations.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await locationsRouter.request(
      "/bulk-register",
      { method: "POST", body: formData },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return res;
  }

  it("status列を含むCSVは、そのステータスでインポートされる", async () => {
    const csv = `id,warehouseId,name,status,memo\nLOC1,WH1,棚A,active,通常棚`;
    const res = await importCsv(csv);
    expect(res.status).toBe(200);

    const rows = await db.select().from(schema.locations);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("active");
  });

  it("status列が無い旧形式のCSVは、既定値'temporary'ではなく'active'としてインポートされる", async () => {
    // 修正前はstatus列自体を書き込んでおらず、DB既定値'temporary'のまま保存されるため
    // GET /?status=activeで抽出できなかった(棚卸画面のロケーション選択が常に空になるバグ)
    const csv = `id,warehouseId,name,memo\nLOC2,WH1,棚B,通常棚`;
    const res = await importCsv(csv);
    expect(res.status).toBe(200);

    const rows = await db.select().from(schema.locations);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("active");
  });

  it("再インポートで既存行のstatusも上書きされる(CSVでの無効化・再有効化に対応)", async () => {
    await importCsv(`id,warehouseId,name,status,memo\nLOC1,WH1,棚A,active,`);
    const res = await importCsv(`id,warehouseId,name,status,memo\nLOC1,WH1,棚A,suspended,`);
    expect(res.status).toBe(200);

    const rows = await db.select().from(schema.locations);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("suspended");
  });

  it("status が3つ以外の行があると、行番号つきの400で、1件も取り込まない(BUG-039 と同じ全件確認)", async () => {
    const csv = `id,warehouseId,name,status,memo\nLOC3,WH1,棚C,active,\nLOC4,WH1,棚D,deleted,\nLOC5,WH1,棚E,,`;
    const res = await importCsv(csv);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({
      success: false,
      message: "3行目: ステータスは active・temporary・suspended のいずれかを指定してください",
    });

    const rows = await db.select().from(schema.locations);
    expect(rows).toHaveLength(0);
  });

  it("status の大文字・前後の空白は受け付け、小文字の3つの値で保存する", async () => {
    const res = await importCsv(`id,warehouseId,name,status,memo\nLOC6,WH1,棚F, ACTIVE ,`);
    expect(res.status).toBe(200);

    const rows = await db.select().from(schema.locations);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("active");
  });
});

describe("PUT /:id の status(3つの値だけ受け付ける)", () => {
  it("3つ以外の status は400・validation のメッセージを返し、ロケーションは変わらない", async () => {
    await registerLocation("LOC1", "棚A");
    const ctx = createExecutionContext();
    const res = await locationsRouter.request(
      "/LOC1",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ warehouseId: "WH1", name: "棚A(改)", status: "deleted" }),
      },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({
      success: false,
      message: "ステータスは active・temporary・suspended のいずれかを指定してください",
    });
    const rows = await db.select().from(schema.locations);
    expect(rows[0]).toMatchObject({ name: "棚A", status: "active" });
  });
});

// TSK-023: 承認機能が有効な間の CSV 取込は、状態を仮登録で書く。既存のロケーションは、仮登録で承認申請中でない行だけ上書きできる
describe("TSK-023: POST /bulk-register (承認機能が有効な間)", () => {
  afterEach(async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
    await db.delete(schema.masterApprovalRequests);
  });

  async function importCsv(csvText: string) {
    const formData = new FormData();
    formData.append("file", new File([csvText], "locations.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await locationsRouter.request("/bulk-register", { method: "POST", body: formData }, env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }
  async function rowOf(id: string) {
    return (await db.select().from(schema.locations)).find((r) => r.id === id);
  }
  const approvalOn = () => env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_location_approval_enabled: true }));

  it("新規は CSV の状態(active)を無視して仮登録で取り込み、仮登録の完了メッセージを返す", async () => {
    await approvalOn();

    const res = await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A,active,");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      message: "承認機能が有効なため、1件を仮登録で取り込みました。画面から承認を申請してください。",
    });
    expect((await rowOf("LOC1"))?.status).toBe("temporary");
  });

  it("既存の仮登録のロケーションは、承認申請中でなければ上書きできる(状態は仮登録のまま)", async () => {
    await approvalOn();
    await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A,,");

    const res = await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A改,suspended,");

    expect(res.status).toBe(200);
    expect(await rowOf("LOC1")).toMatchObject({ name: "棚A改", status: "temporary" });
  });

  it("既存の有効なロケーションがあれば400で、同じCSVの他の行も書かない(行番号付きの文言)", async () => {
    await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A,active,"); // 承認機能が無効の間に登録する(有効)
    await approvalOn();

    const res = await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A改,,\nLOC2,WH1,棚B,,");

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      message: "2行目: ロケーションID「LOC1」は有効のため、承認機能が有効な間は CSV で上書きできません",
    });
    expect(await rowOf("LOC2")).toBeUndefined();
    expect((await rowOf("LOC1"))?.name).toBe("棚A");
  });

  it("仮登録のロケーションでも承認申請中(PENDING)なら400で、書かない", async () => {
    await approvalOn();
    await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A,,");
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-locations-pending",
      targetType: "master_locations",
      targetId: "LOC1",
      requestType: "REGISTER",
      status: "PENDING",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });

    const res = await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A改,,");

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("2行目: ロケーションID「LOC1」は承認申請中のため、CSV で上書きできません");
    expect((await rowOf("LOC1"))?.name).toBe("棚A");
  });

  it("承認済みの申請(承認された登録・変更・停止・削除)があれば、仮登録でも400で、書かない", async () => {
    await approvalOn();
    await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A,,");
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-locations-pending-approved",
      targetType: "master_locations",
      targetId: "LOC1",
      requestType: "UPDATE",
      status: "APPROVED",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });

    const res = await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A改,,");

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("2行目: ロケーションID「LOC1」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません");
    expect((await rowOf("LOC1"))?.name).toBe("棚A");
  });

  it("差戻しの新規申請だけの仮登録は、承認申請中でなければ上書きできる", async () => {
    await approvalOn();
    await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A,,");
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-locations-pending-remanded",
      targetType: "master_locations",
      targetId: "LOC1",
      requestType: "REGISTER",
      status: "REMANDED",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });

    const res = await importCsv("id,warehouseId,name,status,memo\nLOC1,WH1,棚A改,,");

    expect(res.status).toBe(200);
    expect(await rowOf("LOC1")).toMatchObject({ name: "棚A改" });
  });
});
