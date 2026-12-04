import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { warehousesRouter as warehousesRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、マスタの画面の権限を持つユーザーとして呼ぶ
const warehousesRouter = asUserWithScreenPermissions(warehousesRouterBase, MASTER_SCREEN_RESOURCES);

// TSK-023: 倉庫マスタの CSV 取込の承認(会社設定 is_warehouse_approval_enabled)
const db = drizzle(env.DB, { schema });
const now = new Date();

async function setApproval(enabled: boolean) {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify(enabled ? { is_warehouse_approval_enabled: true } : {}));
}

async function bulkCsv(csvData: string) {
  return warehousesRouter.request(
    "/bulk-register",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csvData }),
    },
    env,
  );
}

async function findWarehouse(id: string) {
  return (await db.select().from(schema.warehouses).where(eq(schema.warehouses.id, id)))[0];
}

beforeEach(async () => {
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.warehouseAttachments);
  await db.delete(schema.warehouseAvailableDays);
  await db.delete(schema.warehouses);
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

describe("TSK-023: 倉庫マスタの CSV 取込の承認", () => {
  it("承認 ON の取込は、CSV の status に関わらず新規の行を仮登録で取り込む", async () => {
    await setApproval(true);
    const res = await bulkCsv("id,name,status\nWH-A,倉庫A,active\n");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      message: "承認機能が有効なため、1件を仮登録で取り込みました。画面から承認を申請してください。",
    });
    expect((await findWarehouse("WH-A")).status).toBe("temporary");
  });

  it("承認 ON でも、仮登録のままで申請中でない既存の行は CSV で上書きできる", async () => {
    await db.insert(schema.warehouses).values({ id: "WH-TMP", name: "変更前", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await setApproval(true);
    const res = await bulkCsv("id,name\nWH-TMP,変更後\n");
    expect(res.status).toBe(200);
    expect(await findWarehouse("WH-TMP")).toMatchObject({ name: "変更後", status: "temporary" });
  });

  it("承認 ON で有効(active)の既存行があると400。1件も書き込まない(同じ CSV の新規行も含む)", async () => {
    await db.insert(schema.warehouses).values({ id: "WH-ACT", name: "有効", status: "active", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await setApproval(true);
    const res = await bulkCsv("id,name\nWH-NEW,新規\nWH-ACT,上書き\n");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      message: "3行目: 倉庫「WH-ACT」は有効のため、承認機能が有効な間は CSV で上書きできません",
    });
    expect(await findWarehouse("WH-ACT")).toMatchObject({ name: "有効", status: "active" });
    expect(await findWarehouse("WH-NEW")).toBeUndefined();
  });

  it("承認 ON で、仮登録の行でも承認申請中(PENDING)なら400。1件も書き込まない", async () => {
    await db.insert(schema.warehouses).values({ id: "WH-PEND", name: "申請中", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-W",
      targetType: "master_warehouses",
      targetId: "WH-PEND",
      requestType: "UPDATE",
      status: "PENDING",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv("id,name\nWH-PEND,上書き\n");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("2行目: 倉庫「WH-PEND」は承認申請中のため、CSV で上書きできません");
    expect(await findWarehouse("WH-PEND")).toMatchObject({ name: "申請中" });
  });

  it("承認済みの申請(承認された登録・変更・停止・削除)があれば、仮登録でも400で、書かない", async () => {
    await db.insert(schema.warehouses).values({ id: "WH-PEND", name: "申請中", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-W-approved",
      targetType: "master_warehouses",
      targetId: "WH-PEND",
      requestType: "UPDATE",
      status: "APPROVED",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv("id,name\nWH-PEND,上書き\n");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("2行目: 倉庫「WH-PEND」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません");
    expect(await findWarehouse("WH-PEND")).toMatchObject({ name: "申請中" });
  });

  it("差戻しの新規申請だけの仮登録は、承認申請中でなければ上書きできる", async () => {
    await db.insert(schema.warehouses).values({ id: "WH-PEND", name: "申請中", status: "temporary", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-W-remanded",
      targetType: "master_warehouses",
      targetId: "WH-PEND",
      requestType: "REGISTER",
      status: "REMANDED",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv("id,name\nWH-PEND,上書き\n");
    expect(res.status).toBe(200);
    expect(await findWarehouse("WH-PEND")).toMatchObject({ name: "上書き" });
  });

  it("承認 OFF の取込は今まで通り(CSV の status をそのまま使い、空欄は有効)", async () => {
    await setApproval(false);
    const res = await bulkCsv("id,name,status\nWH-OFF,倉庫OFF,\nWH-OFF2,倉庫OFF2,suspended\n");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, message: "CSVから 2 件の倉庫データを同期(登録・更新)しました" });
    expect((await findWarehouse("WH-OFF")).status).toBe("active");
    expect((await findWarehouse("WH-OFF2")).status).toBe("suspended");
  });
});
