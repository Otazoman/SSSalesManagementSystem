import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import { unitsAdapter } from "./units.adapter";
import { accountsAdapter } from "./accounts.adapter";
import { partnersAdapter } from "./partners.adapter";
import type { ApplyApprovedParams } from "./registry";

// TSK-023 案C: マスタの変更・無効化の申請は、申請前に行を temporary にしてから申請する。差戻し・取下げでは、
// その temporary を申請前の状態へ戻す。申請前の状態は、退避データの previousStatus(画面が入れる)で持つ。
// REGISTER は何もしない。previousStatus が無い・active / suspended 以外は active に戻す。

const db = drizzle(env.DB, { schema });
const now = new Date();

async function seedUnit(code: string, status: string) {
  await db.insert(schema.units).values({
    code,
    name: "個",
    status,
    createdBy: "E001",
    createdAt: now,
    updatedBy: "E001",
    updatedAt: now,
  });
}

async function seedRequest(id: string, targetType: string, targetId: string, requestType: string, memo?: unknown) {
  await db.insert(schema.masterApprovalRequests).values({
    id,
    targetType,
    targetId,
    requestType,
    status: "PENDING",
    applicantId: "user-1",
    createdAt: now,
    updatedAt: now,
  });
  if (memo !== undefined) {
    await db.insert(schema.masterApprovalContexts).values({
      id: `CTX-${id}`,
      requestId: id,
      generalMemo: JSON.stringify(memo),
      createdBy: "E001",
      createdAt: now,
      updatedBy: "E001",
      updatedAt: now,
    });
  }
}

function params(
  requestId: string,
  targetType: string,
  targetId: string,
  requestType: string,
  action: "REMAND" | "CANCEL" | "APPROVE",
): ApplyApprovedParams {
  return {
    db,
    reqParent: { id: requestId, targetId, targetType, requestType, applicantId: "user-1" },
    userId: "user-1",
    now,
    action,
  };
}

async function unitStatus(code: string) {
  const rows = await db.select().from(schema.units).where(eq(schema.units.code, code));
  return rows[0]?.status;
}

beforeEach(async () => {
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.units);
  await db.delete(schema.accounts);
  await db.delete(schema.partners);
});

describe("マスタの差戻し・取下げで行の状態を申請前へ戻す(TSK-023)", () => {
  it("UPDATE の差戻し(無効化の申請): previousStatus が active なら active に戻す", async () => {
    await seedUnit("PCS", "temporary");
    await seedRequest("REQ-1", "master_units", "PCS", "UPDATE", { name: "個", status: "suspended", previousStatus: "active" });

    await unitsAdapter.applyRemanded!(params("REQ-1", "master_units", "PCS", "UPDATE", "REMAND"));
    expect(await unitStatus("PCS")).toBe("active");
  });

  it("UPDATE の取下げ(無効な行の編集): previousStatus が suspended なら suspended に戻す", async () => {
    await seedUnit("PCS", "temporary");
    await seedRequest("REQ-1", "master_units", "PCS", "UPDATE", { name: "ピース", status: "suspended", previousStatus: "suspended" });

    await unitsAdapter.applyRemanded!(params("REQ-1", "master_units", "PCS", "UPDATE", "CANCEL"));
    expect(await unitStatus("PCS")).toBe("suspended");
  });

  it("UPDATE で previousStatus が無い古い申請は active に戻す(snapshot.status が suspended でも戻さない)", async () => {
    await seedUnit("PCS", "temporary");
    await seedRequest("REQ-1", "master_units", "PCS", "UPDATE", { name: "個", status: "suspended" });
    await unitsAdapter.applyRemanded!(params("REQ-1", "master_units", "PCS", "UPDATE", "REMAND"));
    expect(await unitStatus("PCS")).toBe("active");

    await seedUnit("MTR", "temporary");
    await seedRequest("REQ-2", "master_units", "MTR", "UPDATE");
    await unitsAdapter.applyRemanded!(params("REQ-2", "master_units", "MTR", "UPDATE", "REMAND"));
    expect(await unitStatus("MTR")).toBe("active");
  });

  it("UPDATE で previousStatus が temporary・不正な値の時は active に戻す", async () => {
    await seedUnit("PCS", "temporary");
    await seedRequest("REQ-1", "master_units", "PCS", "UPDATE", { name: "個", previousStatus: "temporary" });
    await unitsAdapter.applyRemanded!(params("REQ-1", "master_units", "PCS", "UPDATE", "REMAND"));
    expect(await unitStatus("PCS")).toBe("active");
  });

  it("SUSPEND の取下げ: 退避データが無ければ active に戻す", async () => {
    await seedUnit("PCS", "temporary");
    await seedRequest("REQ-1", "master_units", "PCS", "SUSPEND");

    await unitsAdapter.applyRemanded!(params("REQ-1", "master_units", "PCS", "SUSPEND", "CANCEL"));
    expect(await unitStatus("PCS")).toBe("active");
  });

  it("REGISTER の差戻し: 新規の行は temporary のまま(何もしない)", async () => {
    await seedUnit("PCS", "temporary");
    await seedRequest("REQ-1", "master_units", "PCS", "REGISTER", { name: "個", previousStatus: "active" });

    await unitsAdapter.applyRemanded!(params("REQ-1", "master_units", "PCS", "REGISTER", "REMAND"));
    expect(await unitStatus("PCS")).toBe("temporary");
  });

  it("行が temporary でなければ変えない(他の状態を上書きしない)", async () => {
    await seedUnit("PCS", "active");
    await seedRequest("REQ-1", "master_units", "PCS", "UPDATE", { name: "個", status: "suspended", previousStatus: "suspended" });
    await unitsAdapter.applyRemanded!(params("REQ-1", "master_units", "PCS", "UPDATE", "REMAND"));
    expect(await unitStatus("PCS")).toBe("active");

    await seedUnit("MTR", "suspended");
    await seedRequest("REQ-2", "master_units", "MTR", "SUSPEND");
    await unitsAdapter.applyRemanded!(params("REQ-2", "master_units", "MTR", "SUSPEND", "CANCEL"));
    expect(await unitStatus("MTR")).toBe("suspended");
  });

  it("code を targetId とするマスタ(勘定科目)でも、previousStatus で申請前の状態へ戻す", async () => {
    await db.insert(schema.accounts).values({
      code: "1001",
      name: "現金",
      status: "temporary",
      createdBy: "E001",
      createdAt: now,
      updatedBy: "E001",
      updatedAt: now,
    });
    await seedRequest("REQ-1", "master_accounts", "1001", "UPDATE", { name: "現金", status: "suspended", previousStatus: "active" });

    await accountsAdapter.applyRemanded!(params("REQ-1", "master_accounts", "1001", "UPDATE", "REMAND"));
    const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.code, "1001"));
    expect(rows[0].status).toBe("active");
  });
});

describe("previousStatus は行へ書き込まない・プレビューに出さない(TSK-023)", () => {
  it("取引先の承認: 申請の status(suspended)を反映し、previousStatus は行へ反映しない", async () => {
    await db.insert(schema.partners).values({
      id: "P-1",
      name: "旧名称",
      type: "仕入先",
      status: "temporary",
      createdBy: "system",
      createdAt: now,
      updatedBy: "system",
      updatedAt: now,
    });
    await seedRequest("REQ-1", "master_partners", "P-1", "UPDATE", {
      name: "新名称",
      type: "仕入先",
      status: "suspended",
      previousStatus: "active",
    });

    await partnersAdapter.applyApproved!(params("REQ-1", "master_partners", "P-1", "UPDATE", "APPROVE"));
    const rows = await db.select().from(schema.partners).where(eq(schema.partners.id, "P-1"));
    expect(rows[0].name).toBe("新名称");
    expect(rows[0].status).toBe("suspended");
    expect(Object.keys(rows[0])).not.toContain("previousStatus");
  });

  it("取引先のプレビュー・履歴: previousStatus を画面に返すデータから外す", async () => {
    await db.insert(schema.partners).values({
      id: "P-2",
      name: "旧名称",
      type: "仕入先",
      status: "temporary",
      createdBy: "system",
      createdAt: now,
      updatedBy: "system",
      updatedAt: now,
    });
    await seedRequest("REQ-2", "master_partners", "P-2", "UPDATE", {
      name: "新名称",
      type: "仕入先",
      status: "suspended",
      previousStatus: "active",
    });

    const task = await partnersAdapter.getTaskPreview!({ db, requestId: "REQ-2", targetId: "P-2" });
    expect(task.previewData).toMatchObject({ name: "新名称", status: "suspended" });
    expect(task.previewData).not.toHaveProperty("previousStatus");

    const history = await partnersAdapter.getHistoryPreview!({ db, requestId: "REQ-2", targetId: "P-2", requestType: "UPDATE" });
    expect(history.snapshotNew).toMatchObject({ name: "新名称", status: "suspended" });
    expect(history.snapshotNew).not.toHaveProperty("previousStatus");
    expect(history.snapshotOld).toMatchObject({ id: "P-2", name: "旧名称" });
  });

  it("単位のプレビュー・履歴: previousStatus を画面に返すデータから外す(今の行の状態は残す)", async () => {
    await seedUnit("PCS", "temporary");
    await seedRequest("REQ-3", "master_units", "PCS", "UPDATE", { name: "ピース", status: "suspended", previousStatus: "active" });
    const adapter = unitsAdapter;

    const task = await adapter.getTaskPreview!({ db, requestId: "REQ-3", targetId: "PCS" });
    expect(task.previewData).toMatchObject({ name: "ピース", status: "suspended" });
    expect(task.previewData).not.toHaveProperty("previousStatus");

    const history = await adapter.getHistoryPreview!({ db, requestId: "REQ-3", targetId: "PCS", requestType: "UPDATE" });
    expect(history.snapshotNew).toMatchObject({ name: "ピース", status: "suspended" });
    expect(history.snapshotNew).not.toHaveProperty("previousStatus");
  });
});
