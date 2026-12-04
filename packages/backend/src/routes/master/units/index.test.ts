import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { eq } from "drizzle-orm";
import { unitsRouter as unitsRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、マスタの画面の権限を持つユーザーとして呼ぶ(cookie を付けた呼び出しは、その cookie のまま)
const unitsRouter = asUserWithScreenPermissions(unitsRouterBase, MASTER_SCREEN_RESOURCES);

/**
 * 2-2(エラー処理統一)前の現状挙動を固定するキャラクタリゼーションテスト。
 * ここで固定した「ステータスコード・レスポンスJSONの中身」は、HttpErrorベースへの
 * 書き換え後も一切変化しないことをこのテストで保証する(docs/target-architecture.md 15章の
 * 完了条件「既存APIレスポンス形状・ステータスコードが変化しないこと」に対応)。
 */

const db = drizzle(env.DB, { schema });

async function seedUser() {
  const now = new Date();
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
}

beforeEach(async () => {
  await db.delete(schema.unitConversions);
  await db.delete(schema.units);
  await db.delete(schema.users);
  await seedUser();
});

async function postJson(path: string, body: unknown) {
    const ctx = createExecutionContext();
  const _res = await unitsRouter.request(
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
  it("正常登録は200・successメッセージを返す", async () => {
    const res = await postJson("/register", { code: "BOX", name: "箱" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "単位を登録しました",
      status: "active",
    });
  });

  it("重複コード登録は400・固定メッセージを返す", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    const res = await postJson("/register", { code: "BOX", name: "箱2" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "重複した単位コード、または不正な入力です",
    });
  });
});

describe("PUT /:code", () => {
  it("存在しないコードの更新は404・固定メッセージを返す", async () => {
        const ctx = createExecutionContext();
    const res = await unitsRouter.request(
      "/NOPE",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "存在しない単位", status: "active" }),
      },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "対象の単位が見つかりません",
    });
  });

  it("存在するコードの更新は200・successメッセージを返す", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
        const ctx = createExecutionContext();
    const res = await unitsRouter.request(
      "/BOX",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "箱(改)", status: "active" }),
      },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, message: "単位を更新しました" });
  });
});

describe("PUT /:code の status(3つの値だけ受け付ける)", () => {
  const STATUS_MESSAGE = "ステータスは active・temporary・suspended のいずれかを指定してください";

  async function putUnit(body: unknown) {
    const ctx = createExecutionContext();
    const res = await unitsRouter.request(
      "/BOX",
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
    await postJson("/register", { code: "BOX", name: "箱" });
    const res = await putUnit({ name: "箱(改)", status });
    expect(res.status).toBe(200);
    const rows = await db.select().from(schema.units);
    expect(rows[0]).toMatchObject({ name: "箱(改)", status });
  });

  it("3つ以外の status は400・validation のメッセージを返し、単位は変わらない", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    const res = await putUnit({ name: "箱(改)", status: "deleted" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, message: STATUS_MESSAGE });
    const rows = await db.select().from(schema.units);
    expect(rows[0]).toMatchObject({ name: "箱", status: "active" });
  });
});

describe("DELETE /:code", () => {
  it("無効化前の単位の削除は400・固定メッセージを返す", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
        const ctx = createExecutionContext();
    const res = await unitsRouter.request("/BOX", { method: "DELETE" }, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "削除拒否: 無効化状態の単位のみ物理削除できます",
    });
  });

  it("他テーブルから参照されている単位の削除は400・固定メッセージを返す", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    await postJson("/register", { code: "PCS", name: "個" });
    const now = new Date();
    await db.insert(schema.unitConversions).values({
      id: "conv-1",
      fromUnitCode: "BOX",
      toUnitCode: "PCS",
      conversionFactor: 10,
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
    const suspendCtx = createExecutionContext();
    await unitsRouter.request("/BOX/suspend", { method: "POST" }, env, suspendCtx);
    await waitOnExecutionContext(suspendCtx);

        const ctx = createExecutionContext();
    const res = await unitsRouter.request("/BOX", { method: "DELETE" }, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message:
        "この単位は、すでに品目マスタ等で参照されているため削除できません",
    });
  });

  it("無効化済みで参照されていない単位の削除は200・successメッセージを返す", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    const suspendCtx = createExecutionContext();
    await unitsRouter.request("/BOX/suspend", { method: "POST" }, env, suspendCtx);
    await waitOnExecutionContext(suspendCtx);
        const ctx = createExecutionContext();
    const res = await unitsRouter.request("/BOX", { method: "DELETE" }, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, message: "単位を削除しました" });
  });
});

describe("POST /csv/import", () => {
  it("ファイル未添付は400・固定メッセージを返す", async () => {
    const formData = new FormData();
        const ctx = createExecutionContext();
    const res = await unitsRouter.request(
      "/bulk-register",
      { method: "POST", body: formData },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({ success: false, message: "ファイルがありません" });
  });

  it("ヘッダー不正は400・固定メッセージを返す", async () => {
    const formData = new FormData();
    formData.set(
      "file",
      new File(["foo,bar\n1,2"], "units.csv", { type: "text/csv" }),
    );
        const ctx = createExecutionContext();
    const res = await unitsRouter.request(
      "/bulk-register",
      { method: "POST", body: formData },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "CSVのヘッダーに 'code' または 'name' が見つかりません",
    });
  });

  it("正常なCSVは200・件数入りメッセージを返す", async () => {
    const formData = new FormData();
    formData.set(
      "file",
      new File(["code,name\nBOX,箱"], "units.csv", { type: "text/csv" }),
    );
        const ctx = createExecutionContext();
    const res = await unitsRouter.request(
      "/bulk-register",
      { method: "POST", body: formData },
      env, ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "CSVから 1 件の単位データを安全に同期しました",
    });
  });

  // BUG-002: CSV で取り込んだ単位が、承認機能が無効でも仮登録(temporary)になっていた
  async function importCsv(content: string) {
    const formData = new FormData();
    formData.set("file", new File([content], "units.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await unitsRouter.request("/bulk-register", { method: "POST", body: formData }, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
  }
  async function statusOf(code: string) {
    const rows = await db.select().from(schema.units);
    return rows.find((u) => u.code === code)?.status;
  }

  it("status 列が無い場合、新規の単位は画面の登録と同じ状態(承認機能が無効なら有効)で登録する", async () => {
    await importCsv("code,name\nBOX,箱");
    expect(await statusOf("BOX")).toBe("active");
  });

  it("status 列があれば、その状態で登録・更新する(大文字・前後の空白は受け付ける)", async () => {
    await importCsv("code,name,status\nBOX,箱,suspended\nKG,キログラム, ACTIVE ");
    expect(await statusOf("BOX")).toBe("suspended");
    expect(await statusOf("KG")).toBe("active");

    await importCsv("code,name,status\nBOX,箱,active");
    expect(await statusOf("BOX")).toBe("active");
  });

  it("不正な status の行があれば400で、1件も登録しない(行番号付きの文言)", async () => {
    const formData = new FormData();
    formData.set(
      "file",
      new File(["code,name,status\nBOX,箱,active\nKG,キログラム,unknown"], "units.csv", { type: "text/csv" }),
    );
    const ctx = createExecutionContext();
    const res = await unitsRouter.request("/bulk-register", { method: "POST", body: formData }, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      message: "3行目: ステータスは active・temporary・suspended のいずれかを指定してください",
    });
    expect(await statusOf("BOX")).toBeUndefined();
  });

  it("既存の単位は、status が空欄なら今の状態のままにする", async () => {
    await importCsv("code,name,status\nBOX,箱,suspended");
    await importCsv("code,name,status\nBOX,ハコ,");
    expect(await statusOf("BOX")).toBe("suspended");
  });
});

// TSK-023: 承認機能が有効な間の CSV 取込は、状態を仮登録で書く。既存の行は、仮登録で承認申請中でない行だけ上書きできる
describe("POST /csv/import(承認機能が有効な間)", () => {
  afterEach(async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
    await db.delete(schema.masterApprovalRequests);
  });

  async function importCsvWith(content: string) {
    const formData = new FormData();
    formData.set("file", new File([content], "units.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await unitsRouter.request("/bulk-register", { method: "POST", body: formData }, env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }
  async function rowOf(code: string) {
    const rows = await db.select().from(schema.units);
    return rows.find((u) => u.code === code);
  }

  it("新規は CSV の状態を無視して仮登録で取り込み、仮登録の完了メッセージを返す", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_unit_approval_enabled: true }));

    const res = await importCsvWith("code,name,status\nBOX,箱,active");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      message: "承認機能が有効なため、1件を仮登録で取り込みました。画面から承認を申請してください。",
    });
    expect((await rowOf("BOX"))?.status).toBe("temporary");
  });

  it("既存の仮登録の行は、承認申請中でなければ上書きできる", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_unit_approval_enabled: true }));
    await postJson("/register", { code: "BOX", name: "箱" });
    await db.update(schema.units).set({ status: "temporary" }).where(eq(schema.units.code, "BOX"));

    const res = await importCsvWith("code,name\nBOX,ハコ");

    expect(res.status).toBe(200);
    const row = await rowOf("BOX");
    expect(row?.name).toBe("ハコ");
    expect(row?.status).toBe("temporary");
  });

  it("既存の有効な行があれば400で、1件も書かない(行番号付きの文言・同じCSVの他の行も書かない)", async () => {
    await postJson("/register", { code: "BOX", name: "箱" }); // 承認機能が無効の間に登録する(有効 = active)
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_unit_approval_enabled: true }));

    const res = await importCsvWith("code,name\nKG,キログラム\nBOX,ハコ");

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      message: "3行目: 単位コード「BOX」は有効のため、承認機能が有効な間は CSV で上書きできません",
    });
    expect(await rowOf("KG")).toBeUndefined();
    expect((await rowOf("BOX"))?.name).toBe("箱");
  });

  it("仮登録の行でも承認申請中(PENDING)なら400で、書かない", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_unit_approval_enabled: true }));
    await postJson("/register", { code: "BOX", name: "箱" });
    await db.update(schema.units).set({ status: "temporary" }).where(eq(schema.units.code, "BOX"));
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-units-pending",
      targetType: "master_units",
      targetId: "BOX",
      requestType: "REGISTER",
      status: "PENDING",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });

    const res = await importCsvWith("code,name\nBOX,ハコ");

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      message: "2行目: 単位コード「BOX」は承認申請中のため、CSV で上書きできません",
    });
    expect((await rowOf("BOX"))?.name).toBe("箱");
  });

  it("承認済みの申請(承認された登録・変更・停止・削除)があれば、仮登録でも400で、書かない", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_unit_approval_enabled: true }));
    await postJson("/register", { code: "BOX", name: "箱" });
    await db.update(schema.units).set({ status: "temporary" }).where(eq(schema.units.code, "BOX"));
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-units-pending-approved",
      targetType: "master_units",
      targetId: "BOX",
      requestType: "UPDATE",
      status: "APPROVED",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });

    const res = await importCsvWith("code,name\nBOX,ハコ");

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      message: "2行目: 単位コード「BOX」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません",
    });
    expect((await rowOf("BOX"))?.name).toBe("箱");
  });

  it("差戻しの新規申請だけの仮登録は、承認申請中でなければ上書きできる", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_unit_approval_enabled: true }));
    await postJson("/register", { code: "BOX", name: "箱" });
    await db.update(schema.units).set({ status: "temporary" }).where(eq(schema.units.code, "BOX"));
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-units-pending-remanded",
      targetType: "master_units",
      targetId: "BOX",
      requestType: "REGISTER",
      status: "REMANDED",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });

    const res = await importCsvWith("code,name\nBOX,ハコ");

    expect(res.status).toBe(200);
    expect((await rowOf("BOX"))?.name).toBe("ハコ");
  });
});

describe("GET / と GET /csv/download", () => {
  it("一覧取得は登録済みデータをJSON配列で返す", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
        const ctx = createExecutionContext();
    const res = await unitsRouter.request("/", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ code: string; name: string }>;
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ code: "BOX", name: "箱" });
  });

  it("page/limit指定時は{data,pagination}形式で返す", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    await postJson("/register", { code: "PCS", name: "個" });
    await postJson("/register", { code: "SET", name: "セット" });

        const ctx = createExecutionContext();
    const res = await unitsRouter.request("/?page=1&limit=2", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: Array<{ code: string; name: string }>;
      pagination: { page: number; limit: number; total: number; totalPages: number };
    };
    expect(body.data).toHaveLength(2);
    expect(body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
  });

  it("sortBy=code&sortOrder=descの場合はcodeの降順で返す(page/limit未指定)", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    await postJson("/register", { code: "PCS", name: "個" });
        const ctx = createExecutionContext();
    const res = await unitsRouter.request("/?sortBy=code&sortOrder=desc", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ code: string }>;
    expect(body.map((u) => u.code)).toEqual(["PCS", "BOX"]);
  });

  it("sortBy指定時はpage/limit指定と組み合わせても並び替わる", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
    await postJson("/register", { code: "PCS", name: "個" });
        const ctx = createExecutionContext();
    const res = await unitsRouter.request(
      "/?page=1&limit=10&sortBy=code&sortOrder=desc",
      {},
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ code: string }> };
    expect(body.data.map((u) => u.code)).toEqual(["PCS", "BOX"]);
  });

  it("許可されていないsortByは無視される", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
        const ctx = createExecutionContext();
    const res = await unitsRouter.request("/?sortBy=status", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ code: string }>;
    expect(body.some((u) => u.code === "BOX")).toBe(true);
  });

  it("CSVダウンロードはBOM付きCSVを返す", async () => {
    await postJson("/register", { code: "BOX", name: "箱" });
        const ctx = createExecutionContext();
    const res = await unitsRouter.request("/csv-download", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe(
      "text/csv; charset=utf-8",
    );
    // res.text()はTextDecoderの仕様でBOMを読み飛ばすため、生バイト列で検証する
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const contentAfterBom = new TextDecoder().decode(bytes.slice(3));
    expect(contentAfterBom).toBe('code,name\n"BOX","箱"');
  });
});
