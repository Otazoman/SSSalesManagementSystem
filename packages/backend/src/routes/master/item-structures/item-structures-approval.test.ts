import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { itemStructuresRouter as itemStructuresRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-008: 書き込みの API は画面の権限を確かめるため、マスタの画面の権限を持つユーザーとして呼ぶ
const itemStructuresRouter = asUserWithScreenPermissions(itemStructuresRouterBase, MASTER_SCREEN_RESOURCES);

// TSK-023: 商品構成マスタ(BOM)の CSV 取込の承認(会社設定 is_item_structure_approval_enabled)
const db = drizzle(env.DB, { schema });
const now = new Date();
const HEADER = "id,parentItemId,childItemId,quantityRequired,revision,validFrom,validTo,memo,status";

async function setApproval(enabled: boolean) {
  await env.COMPANY_SETTINGS.put(
    "config",
    JSON.stringify(enabled ? { is_item_structure_approval_enabled: true } : {}),
  );
}

async function seedItem(id: string) {
  await db.insert(schema.items).values({
    id,
    name: `品目${id}`,
    baseUnitCode: "PCS",
    status: "active",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
}

async function seedStructure(id: string, parent: string, child: string, status: string) {
  await db.insert(schema.itemStructures).values({
    id,
    parentItemId: parent,
    childItemId: child,
    quantityRequired: 1,
    revision: "1.0",
    validFrom: now,
    status,
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
}

async function bulkCsv(lines: string[]) {
  const csv = [HEADER, ...lines].join("\n");
  const formData = new FormData();
  formData.set("file", new File([csv], "bom.csv", { type: "text/csv" }));
  const ctx = createExecutionContext();
  const res = await itemStructuresRouter.request("/bulk-register", { method: "POST", body: formData }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function findStructure(id: string) {
  return (await db.select().from(schema.itemStructures).where(eq(schema.itemStructures.id, id)))[0];
}

async function countStructures() {
  return (await db.select().from(schema.itemStructures)).length;
}

beforeEach(async () => {
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.itemStructures);
  await db.delete(schema.itemPrices);
  await db.delete(schema.itemAttachments);
  await db.delete(schema.items);
  await db.delete(schema.units);
  await db.delete(schema.users);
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
  await seedItem("ITEM-A");
  await seedItem("ITEM-B");
  await seedItem("ITEM-C");
});

afterEach(async () => {
  await setApproval(false);
});

describe("TSK-023: 商品構成マスタの CSV 取込の承認", () => {
  it("承認 ON の取込は、CSV の状態に関わらず新規の構成を仮登録で取り込む", async () => {
    await setApproval(true);
    const res = await bulkCsv([",ITEM-A,ITEM-B,1,1.0,,,,active"]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      message: "承認機能が有効なため、1件を仮登録で取り込みました。画面から承認を申請してください。",
    });
    const rows = await db.select().from(schema.itemStructures);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("temporary");
  });

  it("承認 ON でも、仮登録のままで申請中でない既存の構成は CSV で上書きできる(数量も反映)", async () => {
    await seedStructure("BOM-TMP", "ITEM-A", "ITEM-B", "temporary");
    await setApproval(true);
    const res = await bulkCsv([`BOM-TMP,ITEM-A,ITEM-B,3,1.0,,,,active`]);
    expect(res.status).toBe(200);
    expect(await findStructure("BOM-TMP")).toMatchObject({ quantityRequired: 3, status: "temporary" });
  });

  it("承認 ON で有効(active)の既存構成があると400。1件も書き込まない(同じ CSV の新規行も含む)", async () => {
    await seedStructure("BOM-ACT", "ITEM-A", "ITEM-B", "active");
    await setApproval(true);
    const res = await bulkCsv([
      ",ITEM-A,ITEM-C,1,1.0,,,,",
      ",ITEM-A,ITEM-B,5,1.0,,,,",
    ]);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      message: "3行目: 品目構成「親 ITEM-A / 子 ITEM-B / 版 1.0」は有効のため、承認機能が有効な間は CSV で上書きできません",
    });
    expect(await findStructure("BOM-ACT")).toMatchObject({ quantityRequired: 1, status: "active" });
    expect(await countStructures()).toBe(1);
  });

  it("承認 ON で、仮登録の構成でも承認申請中(PENDING)なら400。1件も書き込まない", async () => {
    await seedStructure("BOM-PEND", "ITEM-A", "ITEM-B", "temporary");
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-BOM",
      targetType: "master_structures",
      targetId: "BOM-PEND",
      requestType: "UPDATE",
      status: "PENDING",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv([`BOM-PEND,ITEM-A,ITEM-B,9,1.0,,,,`]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain(
      "2行目: 品目構成「親 ITEM-A / 子 ITEM-B / 版 1.0」は承認申請中のため、CSV で上書きできません",
    );
    expect(await findStructure("BOM-PEND")).toMatchObject({ quantityRequired: 1 });
  });

  it("承認済みの申請(承認された登録・変更・停止・削除)があれば、仮登録でも400で、書かない", async () => {
    await seedStructure("BOM-PEND", "ITEM-A", "ITEM-B", "temporary");
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-BOM-approved",
      targetType: "master_structures",
      targetId: "BOM-PEND",
      requestType: "UPDATE",
      status: "APPROVED",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv([`BOM-PEND,ITEM-A,ITEM-B,9,1.0,,,,`]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain(
      "2行目: 品目構成「親 ITEM-A / 子 ITEM-B / 版 1.0」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません",
    );
    expect(await findStructure("BOM-PEND")).toMatchObject({ quantityRequired: 1 });
  });

  it("差戻しの新規申請だけの仮登録は、承認申請中でなければ上書きできる", async () => {
    await seedStructure("BOM-PEND", "ITEM-A", "ITEM-B", "temporary");
    await db.insert(schema.masterApprovalRequests).values({
      id: "REQ-CSV-BOM-remanded",
      targetType: "master_structures",
      targetId: "BOM-PEND",
      requestType: "REGISTER",
      status: "REMANDED",
      applicantId: "user-001",
      createdAt: now,
      updatedAt: now,
    });
    await setApproval(true);
    const res = await bulkCsv([`BOM-PEND,ITEM-A,ITEM-B,9,1.0,,,,`]);
    expect(res.status).toBe(200);
    expect(await findStructure("BOM-PEND")).toMatchObject({ quantityRequired: 9 });
  });

  it("承認 ON でも、子が停止中の品目の行は黙って飛ばさず、行番号付きの誤りで400。1件も書き込まない", async () => {
    await seedStructure("BOM-SKIP", "ITEM-A", "ITEM-B", "active");
    await db.update(schema.items).set({ status: "suspended" }).where(eq(schema.items.id, "ITEM-B"));
    await setApproval(true);
    const res = await bulkCsv([`,ITEM-A,ITEM-B,1,1.0,,,,`]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe(
      "2行目: 統制エラー: 子部品「品目ITEM-B」は取引停止状態のため構成に採用できません",
    );
    expect(await findStructure("BOM-SKIP")).toMatchObject({ status: "active" });
  });
});
