import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { partnerContactsRouter as partnerContactsRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、マスタの画面の権限を持つユーザーとして呼ぶ(cookie を付けた呼び出しは、その cookie のまま)
const partnerContactsRouter = asUserWithScreenPermissions(partnerContactsRouterBase, MASTER_SCREEN_RESOURCES);

/**
 * 2-2(エラー処理統一)前の現状挙動を固定するキャラクタリゼーションテスト。
 */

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
});

async function seedPartner(id: string, status = "active") {
  const now = new Date();
  await db.insert(schema.partners).values({
    id,
    name: `取引先${id}`,
    status,
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
}

const baseContact = {
  id: "C-1",
  partnerId: "P-1",
  contactType: "SALES",
  internalUserId: null,
  name: "担当者1",
  email: null,
  phone: null,
  fax: null,
  departmentName: null,
  isEmailTarget: true,
  memo: null,
};

async function reqJson(path: string, method: string, body?: unknown) {
    const ctx = createExecutionContext();
  const _res = await partnerContactsRouter.request(
    path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    },
    env, ctx
  );
  await waitOnExecutionContext(ctx);
  return _res;
}

describe("POST /register", () => {
  it("存在しない取引先IDでの登録は400・固定メッセージを返す", async () => {
    const res = await reqJson("/register", "POST", baseContact);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "登録エラー: 指定された取引先コードがマスタに存在しません",
    });
  });

  it("取引停止中の取引先への登録は400・取引先名入りメッセージを返す", async () => {
    await seedPartner("P-1", "suspended");
    const res = await reqJson("/register", "POST", baseContact);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message:
        "登録拒否: 取引先「取引先P-1」は現在取引停止中のため、新しく担当者を登録することはできません",
    });
  });

  it("正常登録は200・固定メッセージを返す", async () => {
    await seedPartner("P-1");
    const res = await reqJson("/register", "POST", baseContact);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "担当者を登録しました",
      status: "active",
      id: baseContact.id,
    });
  });

  it("コード未入力の場合、master_code_formatsの設定(既定PC+4桁)に基づき自動採番される", async () => {
    await seedPartner("P-1");
    const res = await reqJson("/register", "POST", { ...baseContact, id: undefined });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    expect(body.id).toMatch(/^PC-\d{4}$/);
  });
});

describe("PUT /:id", () => {
  it("更新は200・固定メッセージを返す", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact);
    const res = await reqJson("/C-1", "PUT", {
      ...baseContact,
      name: "改名",
      status: "active",
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      message: "担当者情報を更新しました",
    });
  });
});

describe("PUT /:id の status(3つの値だけ受け付ける)", () => {
  it("3つ以外の status は400・validation のメッセージを返し、担当者は変わらない", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact);
    const res = await reqJson("/C-1", "PUT", { ...baseContact, name: "改名", status: "deleted" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      message: "ステータスは active・temporary・suspended のいずれかを指定してください",
    });
    const rows = await db.select().from(schema.partnerContacts);
    expect(rows[0]).toMatchObject({ name: "担当者1", status: "active" });
  });
});

describe("DELETE /:id", () => {
  it("無効化前の担当者の削除は400・固定メッセージを返す", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact);
    const res = await reqJson("/C-1", "DELETE");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({
      success: false,
      message: "削除拒否: 無効化状態の担当者のみ物理削除できます",
    });
  });

  it("無効化済みの担当者の削除は200・固定メッセージを返す", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact);
    await reqJson("/C-1/suspend", "POST");
    const res = await reqJson("/C-1", "DELETE");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, message: "担当者を削除しました" });
  });
});

describe("GET /", () => {
  it("page/limit未指定時は配列をそのまま返す", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact);
        const ctx = createExecutionContext();
    const res = await partnerContactsRouter.request("/", {}, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ id: string }>;
    expect(body.some((c) => c.id === "C-1")).toBe(true);
  });

  it("page/limit指定時は既存の検索条件を維持したまま{data,pagination}形式で返す", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact);
    await reqJson("/register", "POST", { ...baseContact, id: "C-2" });
        const ctx = createExecutionContext();
    const res = await partnerContactsRouter.request(
      "/?partnerId=P-1&page=1&limit=1",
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

// TSK-023: 承認機能が有効な間の CSV 取込は、状態を仮登録で書く。既存の担当者は、仮登録で承認申請中でない行だけ上書きできる
describe("TSK-023: CSV 取込(承認機能が有効な間)", () => {
  const HEADER = "id,partnerId,contactType,internalUserId,name,email,phone,fax,departmentName,isEmailTarget,memo";
  const rowOf = (id: string, name: string) => `${id},P-1,SALES,,${name},,,,,1,`;

  afterEach(async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
    await db.delete(schema.masterApprovalRequests);
  });

  async function bulk(csv: string) {
    const form = new FormData();
    form.append("file", new File([csv], "contacts.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await partnerContactsRouter.request("/bulk-register", { method: "POST", body: form }, env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }
  async function findContact(id: string) {
    return (await db.select().from(schema.partnerContacts)).find((r) => r.id === id);
  }

  it("新規は仮登録で取り込み、仮登録の完了メッセージを返す", async () => {
    await seedPartner("P-1");
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_partner_contact_approval_enabled: true }));

    const res = await bulk([HEADER, rowOf("C-1", "担当者1")].join("\n"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      message: "承認機能が有効なため、1件を仮登録で取り込みました。画面から承認を申請してください。",
    });
    expect((await findContact("C-1"))?.status).toBe("temporary");
  });

  it("取引先マスタに無い取引先の行は取り込まず、完了メッセージに行番号と担当者コードを報告する(他の行は取り込む)", async () => {
    await seedPartner("P-1");
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_partner_contact_approval_enabled: true }));

    const res = await bulk(
      [HEADER, rowOf("C-1", "担当者1"), "C-9,P-9,SALES,,担当者9,,,,,1,", rowOf("C-2", "担当者2")].join("\n"),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.success).toBe(true);
    expect(body.message).toContain("取引先マスタに無い取引先のため取り込まなかった行: 3行目(C-9)");
    expect(await findContact("C-1")).toMatchObject({ name: "担当者1", status: "temporary" });
    expect(await findContact("C-2")).toMatchObject({ name: "担当者2", status: "temporary" });
    expect(await findContact("C-9")).toBeUndefined();
  });

  it("担当者コード・取引先・種別のどれかが空の行は取り込まず、行番号を報告する(全項目が空の行は報告しない)", async () => {
    await seedPartner("P-1");
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_partner_contact_approval_enabled: true }));

    const res = await bulk(
      [
        HEADER,
        rowOf("C-1", "担当者1"),
        ",P-1,SALES,,担当者3,,,,,1,",
        "C-4,P-1,,,担当者4,,,,,1,",
        ",,,,,,,,,,",
      ].join("\n"),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.success).toBe(true);
    expect(body.message).toContain("担当者コード・取引先・種別のどれかが空のため取り込まなかった行: 3行目、4行目");
    expect(body.message).not.toContain("5行目");
    expect(await findContact("C-1")).toMatchObject({ name: "担当者1", status: "temporary" });
    expect(await findContact("C-4")).toBeUndefined();
  });

  it("既存の仮登録の担当者は、承認申請中でなければ上書きできる(状態は仮登録のまま)", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact);
    await db.update(schema.partnerContacts).set({ status: "temporary" }).where(eq(schema.partnerContacts.id, "C-1"));
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_partner_contact_approval_enabled: true }));

    const res = await bulk([HEADER, rowOf("C-1", "担当者改")].join("\n"));

    expect(res.status).toBe(200);
    expect(await findContact("C-1")).toMatchObject({ name: "担当者改", status: "temporary" });
  });

  it("既存の有効な担当者があれば400で、同じCSVの他の行も書かない(行番号付きの文言)", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact); // 承認機能が無効の間に登録する(有効 = active)
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_partner_contact_approval_enabled: true }));

    const res = await bulk([HEADER, rowOf("C-2", "担当者2"), rowOf("C-1", "担当者改")].join("\n"));

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("3行目: 担当者コード「C-1」は有効のため、承認機能が有効な間は CSV で上書きできません");
    expect(await findContact("C-2")).toBeUndefined();
    expect((await findContact("C-1"))?.name).toBe("担当者1");
  });

  it("仮登録の担当者でも承認申請中(PENDING)なら400で、書かない", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact);
    await db.update(schema.partnerContacts).set({ status: "temporary" }).where(eq(schema.partnerContacts.id, "C-1"));
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-contacts-pending",
      targetType: "master_contacts",
      targetId: "C-1",
      requestType: "REGISTER",
      status: "PENDING",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_partner_contact_approval_enabled: true }));

    const res = await bulk([HEADER, rowOf("C-1", "担当者改")].join("\n"));

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("2行目: 担当者コード「C-1」は承認申請中のため、CSV で上書きできません");
    expect((await findContact("C-1"))?.name).toBe("担当者1");
  });

  it("承認済みの申請(承認された登録・変更・停止・削除)があれば、仮登録でも400で、書かない", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact);
    await db.update(schema.partnerContacts).set({ status: "temporary" }).where(eq(schema.partnerContacts.id, "C-1"));
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-contacts-pending-approved",
      targetType: "master_contacts",
      targetId: "C-1",
      requestType: "UPDATE",
      status: "APPROVED",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_partner_contact_approval_enabled: true }));

    const res = await bulk([HEADER, rowOf("C-1", "担当者改")].join("\n"));

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("2行目: 担当者コード「C-1」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません");
    expect((await findContact("C-1"))?.name).toBe("担当者1");
  });

  it("差戻しの新規申請だけの仮登録は、承認申請中でなければ上書きできる", async () => {
    await seedPartner("P-1");
    await reqJson("/register", "POST", baseContact);
    await db.update(schema.partnerContacts).set({ status: "temporary" }).where(eq(schema.partnerContacts.id, "C-1"));
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values({
      id: "req-contacts-pending-remanded",
      targetType: "master_contacts",
      targetId: "C-1",
      requestType: "REGISTER",
      status: "REMANDED",
      applicantId: "EMP001",
      createdAt: now,
      updatedAt: now,
    });
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_partner_contact_approval_enabled: true }));

    const res = await bulk([HEADER, rowOf("C-1", "担当者改")].join("\n"));

    expect(res.status).toBe(200);
    expect((await findContact("C-1"))?.name).toBe("担当者改");
  });
});
