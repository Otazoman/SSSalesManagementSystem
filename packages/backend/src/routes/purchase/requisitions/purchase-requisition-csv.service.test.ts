import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { asc, eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import { purchaseRequisitionsRouter } from "./index";
import { grantScreenPermissionsToRole, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// #14-2⑥: purchase-requisition.service.test.tsから分割(purchase-requisition-csv.service.tsに対応)。
// ロジック変更なし、ファイル分割のみ。ヘルパー関数は既存の慣習(payment-crud.test.ts/
// payment-csv.test.ts)にならい、purchase-requisition-crud.service.test.tsと重複して定義している。

const db = drizzle(env.DB, { schema });
const now = new Date();

async function buildSessionCookieHeader(
  userId: string,
  employeeNumber = userId,
): Promise<string> {
  // TSK-008: 書き込みの API は画面の権限を確かめるため、cookie のロールに購買の画面の権限を付ける
  await grantScreenPermissionsToRole("user", PURCHASE_SCREEN_RESOURCES);
  const token = await signSessionToken(
    {
      userId,
      employeeNumber,
      name: "テストユーザー",
      role: "user",
      deptName: "テスト部署",
      companyName: "テスト会社",
      isAuditEnabled: true,
    },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

async function callCreateRequisition(actorUserId: string, payload: unknown) {
  const formData = new FormData();
  formData.append("requisitionData", JSON.stringify(payload));
  const ctx = createExecutionContext();
  const res = await purchaseRequisitionsRouter.request(
    "/register",
    {
      method: "POST",
      headers: { Cookie: await buildSessionCookieHeader(actorUserId) },
      body: formData,
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function seedUser(id: string, overrides: Partial<typeof schema.users.$inferInsert> = {}) {
  await db.insert(schema.users).values({
    id,
    employeeNumber: id,
    email: `${id}@example.com`,
    name: overrides.name ?? id,
    isActive: overrides.isActive ?? true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

async function seedDepartment(surrogateId: string, id: string, name: string) {
  await db.insert(schema.departments).values({
    surrogateId,
    id,
    name,
    validFrom: now,
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
}

async function seedUnit(code: string) {
  await db.insert(schema.units).values({
    code,
    name: code,
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
}

async function seedAccount(code: string) {
  await db.insert(schema.accounts).values({
    code,
    name: `科目${code}`,
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
}

async function seedPartner(id: string, type = "SUPPLIER") {
  await db.insert(schema.partners).values({
    id,
    name: `仕入先${id}`,
    type,
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
}

async function seedItem(id: string, baseUnitCode: string) {
  await db.insert(schema.items).values({
    id,
    name: `品目${id}`,
    baseUnitCode,
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
}

async function findRequisition(id: string) {
  const rows = await db
    .select()
    .from(schema.purchaseRequests)
    .where(eq(schema.purchaseRequests.id, id));
  return rows[0] ?? null;
}

beforeEach(async () => {
  await db.delete(schema.purchaseRequestAttachments);
  await db.delete(schema.purchaseRequestItems);
  await db.delete(schema.purchaseRequests);
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.departments);
  await db.delete(schema.roles);
  await db.delete(schema.users);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.partners);
  await db.delete(schema.taxCategories);
  await env.COMPANY_SETTINGS.delete("config");

  await seedUser("applicant-1");
  await seedDepartment("dept-a", "D001", "資材部");
  await seedPartner("SUP-CSV-1");
});

describe("CSV入出力", () => {
  it("CSVダウンロードに登録済みの購買申請(仕入先含む)と明細が出力される", async () => {
    await seedUnit("PCS");
    await seedAccount("ACC-1");
    await seedItem("ITEM-1", "PCS");
    await seedPartner("PARTNER-1");
    await callCreateRequisition("applicant-1", {
      id: "PR-CSV-1",
      title: "CSV確認用",
      departmentSurrogateId: "dept-a",
      requestType: "PERIODIC",
      partnerId: "PARTNER-1",
      partnerInputType: "MASTER",
      items: [
        { itemId: "ITEM-1", quantity: 2, estimatedUnitPrice: 1000, accountCode: "ACC-1" },
      ],
    });

    const ctx = createExecutionContext();
    const res = await purchaseRequisitionsRouter.request(
      "/csv-download",
      { headers: { Cookie: await buildSessionCookieHeader("applicant-1") } },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('"PR-CSV-1"');
    expect(text).toContain('"ITEM-1"');
    expect(text).toContain('"PERIODIC"');
    expect(text).toContain('"PARTNER-1"');
  });

  it("CSVインポートで新規の購買申請と明細が作成される", async () => {
    await seedUnit("PCS");
    await seedAccount("ACC-1");
    await seedItem("ITEM-1", "PCS");

    const csvHeader =
      "id,title,departmentSurrogateId,applicantId,requestType,status,totalAmount,memo,itemId,quantity,estimatedUnitPrice,accountCode,itemMemo,partnerId,partnerName";
    const csvRow =
      "PR-CSV-IMPORT-1,インポート確認,dept-a,applicant-1,ONE_TIME,DRAFT,3000,,ITEM-1,3,1000,ACC-1,,SUP-CSV-1,テスト仕入先";
    const csvText = `${csvHeader}\n${csvRow}\n`;

    const formData = new FormData();
    formData.append("file", new File([csvText], "purchase_requisitions.csv", { type: "text/csv" }));

    const ctx = createExecutionContext();
    const res = await purchaseRequisitionsRouter.request(
      "/bulk-register",
      {
        method: "POST",
        headers: { Cookie: await buildSessionCookieHeader("importer-1") },
        body: formData,
      },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);

    const requisition = await findRequisition("PR-CSV-IMPORT-1");
    expect(requisition?.title).toBe("インポート確認");
    expect(requisition?.createdBy).toBe("importer-1");

    const items = await db
      .select()
      .from(schema.purchaseRequestItems)
      .where(eq(schema.purchaseRequestItems.requestId, "PR-CSV-IMPORT-1"));
    expect(items).toHaveLength(1);
    expect(items[0].quantity).toBe(3);
  });

  it("CSVインポートでdepartmentSurrogateId列に部署コード(id)を指定した場合もsurrogateIdへ解決される", async () => {
    await seedUnit("PCS");
    await seedAccount("ACC-1");
    await seedItem("ITEM-1", "PCS");

    const csvHeader =
      "id,title,departmentSurrogateId,applicantId,requestType,status,totalAmount,memo,itemId,quantity,estimatedUnitPrice,accountCode,itemMemo,partnerId,partnerName";
    // "D001"はseedDepartment("dept-a", "D001", ...)の部署コード(id)。surrogateIdではない値。
    const csvRow =
      "PR-CSV-IMPORT-DEPTCODE-1,部署コード解決確認,D001,applicant-1,ONE_TIME,DRAFT,3000,,ITEM-1,3,1000,ACC-1,,SUP-CSV-1,テスト仕入先";
    const csvText = `${csvHeader}\n${csvRow}\n`;

    const formData = new FormData();
    formData.append("file", new File([csvText], "purchase_requisitions.csv", { type: "text/csv" }));

    const ctx = createExecutionContext();
    const res = await purchaseRequisitionsRouter.request(
      "/bulk-register",
      {
        method: "POST",
        headers: { Cookie: await buildSessionCookieHeader("importer-1") },
        body: formData,
      },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);

    const requisition = await findRequisition("PR-CSV-IMPORT-DEPTCODE-1");
    expect(requisition?.departmentSurrogateId).toBe("dept-a");
  });

  it("CSVインポートでdepartmentSurrogateId列が未知の値の場合、その行はスキップされFK違反にならない", async () => {
    await seedUnit("PCS");
    await seedAccount("ACC-1");
    await seedItem("ITEM-1", "PCS");

    const csvHeader =
      "id,title,departmentSurrogateId,applicantId,requestType,status,totalAmount,memo,itemId,quantity,estimatedUnitPrice,accountCode,itemMemo,partnerId,partnerName";
    const csvRow =
      "PR-CSV-IMPORT-UNKNOWNDEPT-1,不明部署確認,NOT-EXIST-DEPT,applicant-1,ONE_TIME,DRAFT,3000,,ITEM-1,3,1000,ACC-1,,SUP-CSV-1,テスト仕入先";
    const csvText = `${csvHeader}\n${csvRow}\n`;

    const formData = new FormData();
    formData.append("file", new File([csvText], "purchase_requisitions.csv", { type: "text/csv" }));

    const ctx = createExecutionContext();
    const res = await purchaseRequisitionsRouter.request(
      "/bulk-register",
      {
        method: "POST",
        headers: { Cookie: await buildSessionCookieHeader("importer-1") },
        body: formData,
      },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);

    // 未知の部署の伝票は取り込まず、部署コードを報告する
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain("部署コード解決不可のため 1 件をスキップ: NOT-EXIST-DEPT");
    const requisition = await findRequisition("PR-CSV-IMPORT-UNKNOWNDEPT-1");
    expect(requisition).toBeNull();
  });

  it("Phase3フォローアップ: CSVダウンロードにitemName/inputTypeが含まれ、DIRECT品目もインポートで復元できる", async () => {
    await seedAccount("ACC-1");
    await seedPartner("PARTNER-1");
    await callCreateRequisition("applicant-1", {
      id: "PR-CSV-DIRECT-1",
      title: "CSV手入力確認用",
      departmentSurrogateId: "dept-a",
      requestType: "ONE_TIME",
      partnerId: "PARTNER-1",
      items: [
        {
          itemId: "FREE-CODE-2",
          itemName: "CSV自由入力品",
          inputType: "DIRECT",
          quantity: 1,
          estimatedUnitPrice: 500,
          accountCode: "ACC-1",
        },
      ],
    });

    const exportCtx = createExecutionContext();
    const exportRes = await purchaseRequisitionsRouter.request(
      "/csv-download",
      { headers: { Cookie: await buildSessionCookieHeader("applicant-1") } },
      env,
      exportCtx,
    );
    await waitOnExecutionContext(exportCtx);
    const csvText = await exportRes.text();
    expect(csvText).toContain('"CSV自由入力品"');
    expect(csvText).toContain('"DIRECT"');

    const csvHeader =
      "id,title,departmentSurrogateId,applicantId,requestType,status,totalAmount,memo,itemId,itemName,inputType,quantity,estimatedUnitPrice,accountCode,itemMemo,partnerId,partnerName";
    const csvRow =
      "PR-CSV-DIRECT-2,インポート手入力確認,dept-a,applicant-1,ONE_TIME,DRAFT,500,,FREE-CODE-3,インポート自由品目,DIRECT,1,500,ACC-1,,SUP-CSV-1,テスト仕入先";
    const importCsvText = `${csvHeader}\n${csvRow}\n`;
    const formData = new FormData();
    formData.append(
      "file",
      new File([importCsvText], "purchase_requisitions.csv", { type: "text/csv" }),
    );

    const importCtx = createExecutionContext();
    const importRes = await purchaseRequisitionsRouter.request(
      "/bulk-register",
      {
        method: "POST",
        headers: { Cookie: await buildSessionCookieHeader("importer-1") },
        body: formData,
      },
      env,
      importCtx,
    );
    await waitOnExecutionContext(importCtx);
    expect(importRes.status).toBe(200);

    const items = await db
      .select()
      .from(schema.purchaseRequestItems)
      .where(eq(schema.purchaseRequestItems.requestId, "PR-CSV-DIRECT-2"));
    expect(items).toHaveLength(1);
    expect(items[0].itemId).toBe("FREE-CODE-3");
    expect(items[0].itemName).toBe("インポート自由品目");
    expect(items[0].inputType).toBe("DIRECT");
  });

  it("CSVインポートで同一購買申請の複数明細がCSVの行順どおりsortOrderに反映される", async () => {
    await seedUnit("PCS");
    await seedAccount("ACC-1");
    await seedItem("ITEM-A", "PCS");
    await seedItem("ITEM-B", "PCS");
    await seedItem("ITEM-C", "PCS");

    const csvHeader =
      "id,title,departmentSurrogateId,applicantId,requestType,status,totalAmount,memo,itemId,quantity,estimatedUnitPrice,accountCode,itemMemo,partnerId,partnerName";
    const row = (itemId: string, quantity: number) =>
      `PR-CSV-SORT-1,並び順確認,dept-a,applicant-1,ONE_TIME,DRAFT,6000,,${itemId},${quantity},1000,ACC-1,,SUP-CSV-1,テスト仕入先`;
    const csvText = [csvHeader, row("ITEM-A", 1), row("ITEM-B", 2), row("ITEM-C", 3), ""].join("\n");

    const formData = new FormData();
    formData.append("file", new File([csvText], "purchase_requisitions.csv", { type: "text/csv" }));

    const ctx = createExecutionContext();
    const res = await purchaseRequisitionsRouter.request(
      "/bulk-register",
      {
        method: "POST",
        headers: { Cookie: await buildSessionCookieHeader("importer-1") },
        body: formData,
      },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);

    const items = await db
      .select()
      .from(schema.purchaseRequestItems)
      .where(eq(schema.purchaseRequestItems.requestId, "PR-CSV-SORT-1"))
      .orderBy(asc(schema.purchaseRequestItems.sortOrder));
    expect(items).toHaveLength(3);
    // sortOrderが0固定だと並びが不定になるため、行順が保持されていることを確認する
    expect(items.map((i) => i.sortOrder)).toEqual([0, 1, 2]);
    expect(items.map((i) => i.itemId)).toEqual(["ITEM-A", "ITEM-B", "ITEM-C"]);
  });
});

// TSK-023: 承認機能が有効な間の CSV 取込。伝票は下書きで取り込み、下書き以外の既存の行は上書きできない(1件も書き込まない)
describe("TSK-023: 購買申請の承認機能が有効な間の CSV 取込", () => {
  const csvHeader =
    "id,title,departmentSurrogateId,applicantId,requestType,status,totalAmount,memo,itemId,quantity,estimatedUnitPrice,accountCode,itemMemo,partnerId,partnerName";
  const rowOf = (id: string, title: string, status: string, totalAmount = 3000) =>
    `${id},${title},dept-a,applicant-1,ONE_TIME,${status},${totalAmount},,ITEM-1,3,1000,ACC-1,,SUP-CSV-1,テスト仕入先`;

  async function importCsv(csvText: string) {
    const formData = new FormData();
    formData.append("file", new File([csvText], "purchase_requisitions.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await purchaseRequisitionsRouter.request(
      "/bulk-register",
      {
        method: "POST",
        headers: { Cookie: await buildSessionCookieHeader("importer-1") },
        body: formData,
      },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return res;
  }

  beforeEach(async () => {
    await seedUnit("PCS");
    await seedAccount("ACC-1");
    await seedItem("ITEM-1", "PCS");
  });

  it("承認が ON の時、新規の行は CSV の状態によらず下書きで取り込まれる", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_requisition_approval_enabled: true }));
    const res = await importCsv(`${csvHeader}\n${rowOf("PR-TSK023-1", "新規", "APPROVED")}\n`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { message: string }).message).toContain("1件を下書きで取り込みました");
    expect((await findRequisition("PR-TSK023-1"))?.status).toBe("DRAFT");
  });

  it("承認が ON の時、既存の下書きの行は CSV で上書きできる", async () => {
    expect((await importCsv(`${csvHeader}\n${rowOf("PR-TSK023-2", "旧", "DRAFT", 1000)}\n`)).status).toBe(200);
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_requisition_approval_enabled: true }));

    const res = await importCsv(`${csvHeader}\n${rowOf("PR-TSK023-2", "新", "APPROVED", 5000)}\n`);
    expect(res.status).toBe(200);
    const requisition = await findRequisition("PR-TSK023-2");
    expect(requisition?.title).toBe("新");
    expect(requisition?.status).toBe("DRAFT");
  });

  it("承認が ON の時、下書き以外の既存の行が1つでもあると、行ごとの誤りを返し1件も書き込まない", async () => {
    expect(
      (await importCsv(`${csvHeader}\n${rowOf("PR-TSK023-3", "承認済み", "APPROVED")}\n${rowOf("PR-TSK023-4", "下書き", "DRAFT", 1000)}\n`)).status,
    ).toBe(200);
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_requisition_approval_enabled: true }));

    const res = await importCsv(
      `${csvHeader}\n${rowOf("PR-TSK023-5", "新規", "DRAFT")}\n${rowOf("PR-TSK023-4", "上書き", "DRAFT")}\n${rowOf("PR-TSK023-3", "上書き", "DRAFT")}\n`,
    );
    expect(res.status).toBe(400);
    const message = ((await res.json()) as { message: string }).message;
    expect(message).toContain("4行目");
    expect(message).toContain("「PR-TSK023-3」は承認済みのため");
    expect(await findRequisition("PR-TSK023-5")).toBeNull();
    expect((await findRequisition("PR-TSK023-4"))?.title).toBe("下書き");
    expect((await findRequisition("PR-TSK023-3"))?.title).toBe("承認済み");
  });

  it("承認が OFF の時は、CSV の状態のまま取り込まれる(今までどおり)", async () => {
    const res = await importCsv(`${csvHeader}\n${rowOf("PR-TSK023-6", "OFF", "APPROVED")}\n`);
    expect(res.status).toBe(200);
    expect((await findRequisition("PR-TSK023-6"))?.status).toBe("APPROVED");
  });
});

// 部署が空・取引先が空の伝票は、取り込まずに行番号と伝票IDを報告する(他の伝票は取り込む)
describe("CSV取込: 部署・取引先が空の伝票は飛ばして報告する", () => {
  const csvHeader =
    "id,title,departmentSurrogateId,applicantId,requestType,status,totalAmount,memo,itemId,quantity,estimatedUnitPrice,accountCode,itemMemo,partnerId,partnerName";
  // 取引先ID(partnerId)・取引先名(partnerName)を指定した行。取引先IDは購買申請では必須(マスタの取引先)
  const row = (id: string, dept: string, partnerId: string, partnerName = "") =>
    `${id},取込確認,${dept},applicant-1,ONE_TIME,DRAFT,3000,,ITEM-1,3,1000,ACC-1,,${partnerId},${partnerName}`;
  const OK = "SUP-CSV-1";

  async function importRequisitionsCsv(rows: string[]) {
    const formData = new FormData();
    formData.append("file", new File([[csvHeader, ...rows].join("\n")], "purchase_requisitions.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await purchaseRequisitionsRouter.request(
      "/bulk-register",
      { method: "POST", headers: { Cookie: await buildSessionCookieHeader("importer-1") }, body: formData },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return res;
  }

  beforeEach(async () => {
    await seedUnit("PCS");
    await seedAccount("ACC-1");
    await seedItem("ITEM-1", "PCS");
  });

  it("部署が空の伝票は取り込まず、行番号と伝票IDを報告し、他の伝票は取り込む", async () => {
    const res = await importRequisitionsCsv([
      row("PR-RPT-1", "dept-a", OK),
      row("PR-RPT-2", "", OK),
      row("PR-RPT-3", "dept-a", OK),
    ]);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.message).toBe(
      "CSVから 2 件の購買申請データ(総明細行数: 2行)をインポート・完全同期しました。部署が空のため取り込まなかった行: 3行目(PR-RPT-2)",
    );
    expect(await findRequisition("PR-RPT-1")).not.toBeNull();
    expect(await findRequisition("PR-RPT-2")).toBeNull();
    expect(await findRequisition("PR-RPT-3")).not.toBeNull();
  });

  it("取引先ID(partnerId)が空の伝票は取り込まず、行番号と伝票IDを報告する", async () => {
    const res = await importRequisitionsCsv([row("PR-RPT-4", "dept-a", ""), row("PR-RPT-5", "dept-a", OK)]);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { message: string };
    expect(body.message).toBe(
      "CSVから 1 件の購買申請データ(総明細行数: 1行)をインポート・完全同期しました。取引先が空のため取り込まなかった行: 2行目(PR-RPT-4)",
    );
    expect(await findRequisition("PR-RPT-4")).toBeNull();
    expect(await findRequisition("PR-RPT-5")).not.toBeNull();
  });

  it("取引先名(partnerName)だけがあり取引先ID(partnerId)が空の伝票は、取引先が空として飛ばして報告する", async () => {
    const res = await importRequisitionsCsv([row("PR-RPT-9", "dept-a", "", "手入力の取引先"), row("PR-RPT-10", "dept-a", OK)]);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { message: string };
    expect(body.message).toBe(
      "CSVから 1 件の購買申請データ(総明細行数: 1行)をインポート・完全同期しました。取引先が空のため取り込まなかった行: 2行目(PR-RPT-9)",
    );
    expect(await findRequisition("PR-RPT-9")).toBeNull();
    expect(await findRequisition("PR-RPT-10")).not.toBeNull();
  });

  it("複数行の伝票で1行でも取引先ID(partnerId)が空があると、伝票ごと飛ばし、空の行の行番号を並べて報告する", async () => {
    const res = await importRequisitionsCsv([
      row("PR-RPT-6", "dept-a", OK),
      row("PR-RPT-6", "dept-a", ""),
      row("PR-RPT-7", "dept-a", OK),
    ]);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { message: string };
    expect(body.message).toBe(
      "CSVから 1 件の購買申請データ(総明細行数: 1行)をインポート・完全同期しました。取引先が空のため取り込まなかった行: 3行目(PR-RPT-6)",
    );
    expect(await findRequisition("PR-RPT-6")).toBeNull();
    expect(await findRequisition("PR-RPT-7")).not.toBeNull();
  });

  it("取引先ID(partnerId)がある行は、取引先名(partnerName)が空でも取り込まれる", async () => {
    await seedPartner("SUP-RPT-1");
    const res = await importRequisitionsCsv([row("PR-RPT-8", "dept-a", "SUP-RPT-1")]);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { message: string };
    expect(body.message).not.toContain("取り込まなかった行");
    expect(await findRequisition("PR-RPT-8")).not.toBeNull();
  });
});

// TSK-029: 購買区分(requestType)は ONE_TIME・PERIODIC・PREPAYMENT のどれか。空欄は ONE_TIME(都度)。
// 誤りが1つでもあれば、状態の誤りと一緒に行番号つきで全部返し、1件も書き込まない
describe("TSK-029: 購買申請の CSV の購買区分(requestType)", () => {
  const csvHeader =
    "id,title,departmentSurrogateId,applicantId,requestType,status,totalAmount,memo,itemId,quantity,estimatedUnitPrice,accountCode,itemMemo,partnerId,partnerName";

  function requisitionRow(id: string, requestType: string, status = "DRAFT") {
    return `${id},種類確認,dept-a,applicant-1,${requestType},${status},0,,ITEM-1,1,1000,ACC-1,,SUP-CSV-1,テスト仕入先`;
  }

  async function importCsv(lines: string[]) {
    const formData = new FormData();
    const csvText = [csvHeader, ...lines].join("\n") + "\n";
    formData.append("file", new File([csvText], "purchase_requisitions.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await purchaseRequisitionsRouter.request(
      "/bulk-register",
      {
        method: "POST",
        headers: { Cookie: await buildSessionCookieHeader("importer-1") },
        body: formData,
      },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return res;
  }

  async function seedMasters() {
    await seedUnit("PCS");
    await seedAccount("ACC-1");
    await seedItem("ITEM-1", "PCS");
  }

  it.each([
    ["ONE_TIME", "都度"],
    ["PERIODIC", "定期"],
    ["PREPAYMENT", "前払"],
  ])("購買区分 %s の行は、そのまま取り込まれる", async (requestType) => {
    await seedMasters();

    const res = await importCsv([requisitionRow(`PR-TYPE-${requestType}`, requestType)]);

    expect(res.status).toBe(200);
    expect((await findRequisition(`PR-TYPE-${requestType}`))?.requestType).toBe(requestType);
  });

  it("購買区分が空欄の行は、ONE_TIME(都度)で取り込まれる", async () => {
    await seedMasters();

    const res = await importCsv([requisitionRow("PR-TYPE-EMPTY", "")]);

    expect(res.status).toBe(200);
    expect((await findRequisition("PR-TYPE-EMPTY"))?.requestType).toBe("ONE_TIME");
  });

  it("許可されない購買区分は400・行番号つきの案内で、1件も書き込まない", async () => {
    await seedMasters();

    const res = await importCsv([
      requisitionRow("PR-TYPE-OK", "PERIODIC"),
      requisitionRow("PR-TYPE-BAD", "SPOT"),
    ]);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message:
        "3行目: 購買区分(requestType)は ONE_TIME(都度)・PERIODIC(定期)・PREPAYMENT(前払)のどれかで入力してください",
    });
    expect(await findRequisition("PR-TYPE-OK")).toBeNull();
    expect(await findRequisition("PR-TYPE-BAD")).toBeNull();
  });

  it("購買区分の誤りは、状態の誤りと一緒に行番号つきで全部返す", async () => {
    await seedMasters();

    const res = await importCsv([
      requisitionRow("PR-TYPE-A", "SPOT"),
      requisitionRow("PR-TYPE-B", "ONE_TIME", "bogus"),
      requisitionRow("PR-TYPE-C", "XXX", "bogus"),
    ]);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: [
        "2行目: 購買区分(requestType)は ONE_TIME(都度)・PERIODIC(定期)・PREPAYMENT(前払)のどれかで入力してください",
        "3行目: 状態は DRAFT・APPROVED のいずれかを指定してください",
        "4行目: 状態は DRAFT・APPROVED のいずれかを指定してください",
        "4行目: 購買区分(requestType)は ONE_TIME(都度)・PERIODIC(定期)・PREPAYMENT(前払)のどれかで入力してください",
      ].join("\n"),
    });
    expect(await findRequisition("PR-TYPE-A")).toBeNull();
    expect(await findRequisition("PR-TYPE-B")).toBeNull();
    expect(await findRequisition("PR-TYPE-C")).toBeNull();
  });

  it("承認機能が有効な間も、購買区分の誤りは400で1件も書き込まない", async () => {
    await seedMasters();
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_requisition_approval_enabled: true }));

    const res = await importCsv([requisitionRow("PR-TYPE-APV", "SPOT")]);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message:
        "2行目: 購買区分(requestType)は ONE_TIME(都度)・PERIODIC(定期)・PREPAYMENT(前払)のどれかで入力してください",
    });
    expect(await findRequisition("PR-TYPE-APV")).toBeNull();
    await env.COMPANY_SETTINGS.delete("config");
  });

  it("CSV ダウンロードで出力した購買区分を、そのまま再取込できる", async () => {
    await seedMasters();
    await callCreateRequisition("applicant-1", {
      id: "PR-TYPE-RT",
      title: "往復確認",
      departmentSurrogateId: "dept-a",
      requestType: "PREPAYMENT",
      partnerId: "SUP-CSV-1",
      partnerInputType: "MASTER",
      items: [{ itemId: "ITEM-1", quantity: 1, estimatedUnitPrice: 1000 }],
    });

    const ctx = createExecutionContext();
    const exported = await purchaseRequisitionsRouter.request(
      "/csv-download",
      { headers: { Cookie: await buildSessionCookieHeader("applicant-1") } },
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    const csvText = await exported.text();

    const formData = new FormData();
    formData.append("file", new File([csvText], "purchase_requisitions.csv", { type: "text/csv" }));
    const importCtx = createExecutionContext();
    const res = await purchaseRequisitionsRouter.request(
      "/bulk-register",
      { method: "POST", headers: { Cookie: await buildSessionCookieHeader("importer-1") }, body: formData },
      env,
      importCtx,
    );
    await waitOnExecutionContext(importCtx);

    expect(res.status).toBe(200);
    expect((await findRequisition("PR-TYPE-RT"))?.requestType).toBe("PREPAYMENT");
  });
});
