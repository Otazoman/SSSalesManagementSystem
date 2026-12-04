import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { accountsRouter as accountsRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、マスタの画面の権限を持つユーザーとして呼ぶ
const accountsRouter = asUserWithScreenPermissions(accountsRouterBase, MASTER_SCREEN_RESOURCES);

// TSK-023: 勘定科目マスタの CSV 取込の承認(会社設定 is_account_approval_enabled)
const db = drizzle(env.DB, { schema });
const now = new Date();

async function setApproval(enabled: boolean) {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify(enabled ? { is_account_approval_enabled: true } : {}));
}

async function bulkCsv(csv: string) {
  const formData = new FormData();
  formData.append("file", new Blob([csv], { type: "text/csv" }), "accounts.csv");
  const ctx = createExecutionContext();
  const res = await accountsRouter.request("/bulk-register", { method: "POST", body: formData }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function findAccount(code: string) {
  return (await db.select().from(schema.accounts).where(eq(schema.accounts.code, code)))[0];
}

beforeEach(async () => {
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.accounts);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
});

afterEach(async () => {
  await setApproval(false);
});

describe("TSK-023: 勘定科目マスタの CSV 取込の承認", () => {
  it("承認 ON の取込は、CSV の status に関わらず新規の科目を仮登録で取り込む", async () => {
    await setApproval(true);
    const res = await bulkCsv("code,name,externalMappingCode,status,memo\n9001,新科目,,active,\n");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      message: "承認機能が有効なため、1件を仮登録で取り込みました。画面から承認を申請してください。",
    });
    expect((await findAccount("9001")).status).toBe("temporary");
  });

  it("承認 ON でも、仮登録のままで申請中でない既存の科目は CSV で上書きできる", async () => {
    await db.insert(schema.accounts).values({ code: "9002", name: "変更前", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await setApproval(true);
    const res = await bulkCsv("code,name\n9002,変更後\n");
    expect(res.status).toBe(200);
    expect(await findAccount("9002")).toMatchObject({ name: "変更後", status: "temporary" });
  });

  it("承認 ON で有効(active)の既存科目があると400。1件も書き込まない(同じ CSV の新規行も含む)", async () => {
    await db.insert(schema.accounts).values({ code: "9003", name: "有効", status: "active", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await setApproval(true);
    const res = await bulkCsv("code,name\n9004,新規\n9003,上書き\n");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain(
      "3行目: 科目「9003」は有効のため、承認機能が有効な間は CSV で上書きできません",
    );
    expect(await findAccount("9003")).toMatchObject({ name: "有効", status: "active" });
    expect(await findAccount("9004")).toBeUndefined();
  });

  it("承認 ON で、仮登録の科目でも承認申請中(PENDING)なら400。1件も書き込まない", async () => {
    await db.insert(schema.accounts).values({ code: "9005", name: "申請中", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-A",
      targetType: "master_accounts",
      targetId: "9005",
      requestType: "UPDATE",
      status: "PENDING",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv("code,name\n9005,上書き\n");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain(
      "2行目: 科目「9005」は承認申請中のため、CSV で上書きできません",
    );
    expect(await findAccount("9005")).toMatchObject({ name: "申請中" });
  });

  it("承認済みの申請(承認された登録・変更・停止・削除)があれば、仮登録でも400で、書かない", async () => {
    await db.insert(schema.accounts).values({ code: "9005", name: "申請中", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-A-approved",
      targetType: "master_accounts",
      targetId: "9005",
      requestType: "UPDATE",
      status: "APPROVED",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv("code,name\n9005,上書き\n");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain(
      "2行目: 科目「9005」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません",
    );
    expect(await findAccount("9005")).toMatchObject({ name: "申請中" });
  });

  it("差戻しの新規申請だけの仮登録は、承認申請中でなければ上書きできる", async () => {
    await db.insert(schema.accounts).values({ code: "9005", name: "申請中", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-A-remanded",
      targetType: "master_accounts",
      targetId: "9005",
      requestType: "REGISTER",
      status: "REMANDED",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv("code,name\n9005,上書き\n");
    expect(res.status).toBe(200);
    expect(await findAccount("9005")).toMatchObject({ name: "上書き" });
  });

  it("承認 OFF の取込は今まで通り(CSV の status をそのまま使う)", async () => {
    await setApproval(false);
    const res = await bulkCsv("code,name,externalMappingCode,status,memo\n9006,有効科目,,active,\n");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      message: "1件の科目をパース・同期しました(新規追加分は承認待ち状態となります)",
    });
    expect((await findAccount("9006")).status).toBe("active");
  });
});
