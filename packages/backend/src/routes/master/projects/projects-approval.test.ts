import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { projectsRouter as projectsRouterBase } from "./index";
import { getTargetAdapter } from "../../../workflow-engine/target-adapters/registry";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、マスタの画面の権限を持つユーザーとして呼ぶ(cookie を付けた呼び出しは、その cookie のまま)
const projectsRouter = asUserWithScreenPermissions(projectsRouterBase, MASTER_SCREEN_RESOURCES);

// BUG-097: プロジェクトマスタの承認(会社設定 is_project_approval_enabled)。手本は単位マスタ
const db = drizzle(env.DB, { schema });
const now = new Date();

async function setApproval(enabled: boolean) {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify(enabled ? { is_project_approval_enabled: true } : {}));
}

async function reqJson(path: string, method: string, body?: unknown) {
  const ctx = createExecutionContext();
  const res = await projectsRouter.request(
    path,
    {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function findProject(id: string) {
  return (await db.select().from(schema.projects).where(eq(schema.projects.id, id)))[0];
}

beforeEach(async () => {
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.orders);
  await db.delete(schema.purchaseRequests);
  await db.delete(schema.projects);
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

describe("プロジェクトマスタの承認(BUG-097)", () => {
  it("承認 ON の新規登録は仮登録(temporary)になる。OFF なら今まで通り有効", async () => {
    await setApproval(true);
    const on = await reqJson("/register", "POST", { id: "PJ-ON", name: "承認あり" });
    expect(((await on.json()) as { status: string }).status).toBe("temporary");
    expect((await findProject("PJ-ON")).status).toBe("temporary");

    await setApproval(false);
    await reqJson("/register", "POST", { id: "PJ-OFF", name: "承認なし" });
    expect((await findProject("PJ-OFF")).status).toBe("active");
  });

  it("変更申請の前に、今の内容のまま状態だけ temporary にしてロックできる。status を送らなければ状態は変わらない", async () => {
    await reqJson("/register", "POST", { id: "PJ-1", name: "元の名前" });
    await reqJson("/PJ-1", "PUT", { name: "元の名前", status: "temporary" });
    expect((await findProject("PJ-1")).status).toBe("temporary");

    await reqJson("/PJ-1", "PUT", { name: "別の名前" });
    expect(await findProject("PJ-1")).toMatchObject({ name: "別の名前", status: "temporary" });
  });

  async function bulkCsv(csv: string) {
    const formData = new FormData();
    formData.append("file", new Blob([csv], { type: "text/csv" }), "projects.csv");
    const ctx = createExecutionContext();
    const res = await projectsRouter.request("/bulk-register", { method: "POST", body: formData }, env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }

  it("TSK-023: 承認 ON の CSV取込は、新規の行を仮登録で取り込む(CSV の status は無視する)", async () => {
    await setApproval(true);
    const res = await bulkCsv("id,name,status\nPJ-CSV,CSV,active\n");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { message: string }).message).toBe(
      "承認機能が有効なため、1件を仮登録で取り込みました。画面から承認を申請してください。",
    );
    expect((await findProject("PJ-CSV")).status).toBe("temporary");
  });

  it("TSK-023: 承認 ON でも、仮登録のままで申請中でない既存の行は CSV で上書きできる", async () => {
    await db.insert(schema.projects).values({ id: "PJ-TMP", name: "変更前", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await setApproval(true);
    const res = await bulkCsv("id,name\nPJ-TMP,変更後\n");
    expect(res.status).toBe(200);
    expect(await findProject("PJ-TMP")).toMatchObject({ name: "変更後", status: "temporary" });
  });

  it("TSK-023: 承認 ON で有効(active)の既存行があると400。1件も書き込まない(同じ CSV の新規行も含む)", async () => {
    await db.insert(schema.projects).values({ id: "PJ-ACT", name: "有効", status: "active", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await setApproval(true);
    const res = await bulkCsv("id,name\nPJ-NEW-X,新規\nPJ-ACT,上書き\n");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain("3行目: プロジェクト「PJ-ACT」は有効のため、承認機能が有効な間は CSV で上書きできません");
    expect(await findProject("PJ-ACT")).toMatchObject({ name: "有効", status: "active" });
    expect(await findProject("PJ-NEW-X")).toBeUndefined();
  });

  it("TSK-023: 承認 ON で、仮登録の行でも承認申請中(PENDING)なら400。1件も書き込まない", async () => {
    await db.insert(schema.projects).values({ id: "PJ-PEND", name: "申請中", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-P",
      targetType: "master_projects",
      targetId: "PJ-PEND",
      requestType: "UPDATE",
      status: "PENDING",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv("id,name\nPJ-PEND,上書き\n");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("2行目: プロジェクト「PJ-PEND」は承認申請中のため、CSV で上書きできません");
    expect(await findProject("PJ-PEND")).toMatchObject({ name: "申請中" });
  });

  it("承認済みの申請(承認された登録・変更・停止・削除)があれば、仮登録でも400で、書かない", async () => {
    await db.insert(schema.projects).values({ id: "PJ-PEND", name: "申請中", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-P-approved",
      targetType: "master_projects",
      targetId: "PJ-PEND",
      requestType: "UPDATE",
      status: "APPROVED",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv("id,name\nPJ-PEND,上書き\n");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("2行目: プロジェクト「PJ-PEND」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません");
    expect(await findProject("PJ-PEND")).toMatchObject({ name: "申請中" });
  });

  it("差戻しの新規申請だけの仮登録は、承認申請中でなければ上書きできる", async () => {
    await db.insert(schema.projects).values({ id: "PJ-PEND", name: "申請中", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-P-remanded",
      targetType: "master_projects",
      targetId: "PJ-PEND",
      requestType: "REGISTER",
      status: "REMANDED",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv("id,name\nPJ-PEND,上書き\n");
    expect(res.status).toBe(200);
    expect(await findProject("PJ-PEND")).toMatchObject({ name: "上書き" });
  });

  it("承認: 新規登録は仮登録の行を有効にし、変更申請は退避した内容(名前・期間・メモ)を反映する", async () => {
    const adapter = getTargetAdapter("master_projects")!;
    const reqParent = (id: string, targetId: string, requestType: string) => ({
      id,
      targetId,
      targetType: "master_projects",
      requestType,
      applicantId: "user-001",
    });

    await db.insert(schema.projects).values({ id: "PJ-NEW", name: "新規", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await adapter.applyApproved({ db, reqParent: reqParent("REQ-1", "PJ-NEW", "REGISTER"), userId: "user-001", now });
    expect((await findProject("PJ-NEW")).status).toBe("active");

    await db.insert(schema.projects).values({ id: "PJ-UPD", name: "変更前", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-2",
      targetType: "master_projects",
      targetId: "PJ-UPD",
      requestType: "UPDATE",
      status: "PENDING",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(schema.masterApprovalContexts).values({
      id: "CTX-2",
      requestId: "REQ-2",
      generalMemo: JSON.stringify({ name: "変更後", memo: "メモ", startDate: "2026-04-01", endDate: "", status: "active" }),
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    await adapter.applyApproved({ db, reqParent: reqParent("REQ-2", "PJ-UPD", "UPDATE"), userId: "user-001", now });
    const updated = await findProject("PJ-UPD");
    expect(updated).toMatchObject({ name: "変更後", memo: "メモ", status: "active", endDate: null });
    expect(updated.startDate?.toISOString().slice(0, 10)).toBe("2026-04-01");
  });

  it("承認タスクのプレビューは、変更申請なら退避した変更後の内容を出す", async () => {
    const adapter = getTargetAdapter("master_projects")!;
    await db.insert(schema.projects).values({ id: "PJ-P", name: "今の名前", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-P",
      targetType: "master_projects",
      targetId: "PJ-P",
      requestType: "UPDATE",
      status: "PENDING",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(schema.masterApprovalContexts).values({
      id: "CTX-P",
      requestId: "REQ-P",
      generalMemo: JSON.stringify({ name: "新しい名前" }),
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    const task = await adapter.getTaskPreview!({ db, requestId: "REQ-P", targetId: "PJ-P" });
    expect(task.targetName).toBe("今の名前");
    expect(task.previewData).toMatchObject({ id: "PJ-P", name: "新しい名前" });
  });
});
