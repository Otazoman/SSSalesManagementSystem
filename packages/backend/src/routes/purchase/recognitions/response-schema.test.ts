import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { purchaseRecognitionsRouter as purchaseRecognitionsRouterBase } from "./index";
import {
  purchaseRecognitionListResponseSchema,
  purchaseRecognitionDetailResponseSchema,
  purchaseRecognitionMutationResponseSchema,
  orderRecognitionProgressResponseSchema,
} from "shared/purchase/recognitions";
import * as v from "valibot";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 仕入の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const purchaseRecognitionsRouter = asUserWithScreenPermissions(purchaseRecognitionsRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

beforeEach(async () => {
  await db.delete(schema.purchaseRecognitionAttachments);
  await db.delete(schema.purchaseRecognitionReceipts);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.taxCategories);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.items);
  await db.delete(schema.units);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));

  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({ id: "P-1", name: "仕入先1", ...audit });
  await db.insert(schema.units).values({ code: "EA", name: "個", ...audit });
  await db.insert(schema.taxCategories).values({ code: "TAX_10", name: "10%標準税率", taxType: "STANDARD", taxRate: 0.1 });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await purchaseRecognitionsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

// 仕入を1件登録する(POST /register は multipart の recognitionData を受ける)
async function register(): Promise<Response> {
  const fd = new FormData();
  fd.append(
    "recognitionData",
    JSON.stringify({
      title: "テスト仕入",
      partnerId: "P-1",
      recognitionDate: now.toISOString(),
      totalAmount: 11000,
      taxAmount: 1000,
      items: [{ itemId: "ITEM-1", itemName: "品目A", quantity: 1, unitPrice: 10000, taxCategoryCode: "TAX_10" }],
    }),
  );
  return call("/register", { method: "POST", body: fd });
}

describe("発注から選択(ピッカー)用の仕入残数量の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET /order-progress/:orderId の応答は orderRecognitionProgressResponseSchema に合う", async () => {
    await db.insert(schema.orders).values({
      id: "PO-1",
      partnerId: "P-1",
      orderDate: now,
      status: "APPROVED",
      totalAmount: 10000,
      taxAmount: 0,
      ...audit,
    });
    await db.insert(schema.orderItems).values({
      id: "POI-1",
      orderId: "PO-1",
      itemId: "ITEM-1",
      itemName: "品目A",
      quantity: 2,
      unitPrice: 5000,
      unitCode: "EA",
      taxCategoryCode: "TAX_10",
      sortOrder: 1,
    });
    const res = await call("/order-progress/PO-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(orderRecognitionProgressResponseSchema, body).success).toBe(true);
  });
});

describe("仕入の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は purchaseRecognitionMutationResponseSchema に合う", async () => {
    const res = await register();
    expect(res.status).toBe(200);
    expect(v.safeParse(purchaseRecognitionMutationResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は purchaseRecognitionListResponseSchema に合う(0件・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(purchaseRecognitionListResponseSchema, await empty.json()).success).toBe(true);

    await register();
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(purchaseRecognitionListResponseSchema, body).success).toBe(true);
  });

  it("GET / (page・limit 指定)の応答は {data, pagination} として purchaseRecognitionListResponseSchema に合う", async () => {
    await register();
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(false);
    expect(v.safeParse(purchaseRecognitionListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は purchaseRecognitionDetailResponseSchema に合う", async () => {
    const reg = (await (await register()).json()) as { id: string };
    const res = await call(`/${reg.id}`);
    expect(res.status).toBe(200);
    expect(v.safeParse(purchaseRecognitionDetailResponseSchema, await res.json()).success).toBe(true);
  });

  it("添付(R2保存と外部URL)がある仕入の詳細の応答は purchaseRecognitionDetailResponseSchema に合う", async () => {
    const reg = (await (await register()).json()) as { id: string };
    await db.insert(schema.purchaseRecognitionAttachments).values([
      { id: "PRA-1", purchaseRecognitionId: reg.id, fileName: "r2.pdf", storageType: "R2", attachmentR2Path: "purchase/r2.pdf", fileType: "PDF", uploadedById: "user-001", uploadedAt: now },
      { id: "PRA-2", purchaseRecognitionId: reg.id, fileName: "link", storageType: "EXTERNAL", externalUrl: "https://example.com/doc", fileType: "OTHER", uploadedById: "user-001", uploadedAt: now },
    ]);
    const res = await call(`/${reg.id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { attachments: unknown[]; items: unknown[] };
    expect(body.attachments).toHaveLength(2);
    expect(body.items).toHaveLength(1);
    expect(v.safeParse(purchaseRecognitionDetailResponseSchema, body).success).toBe(true);
  });
});

// 段階D: 仕入の書き込み API(CSV取込・修正・削除・承認申請・削除申請)の応答を、検査フラグ on で確かめる
describe("仕入の書き込みの応答が shared の定義に合う(検査フラグ on)", () => {
  function recognitionForm(title: string) {
    const fd = new FormData();
    fd.append(
      "recognitionData",
      JSON.stringify({
        title,
        partnerId: "P-1",
        recognitionDate: now.toISOString(),
        totalAmount: 11000,
        taxAmount: 1000,
        items: [{ itemId: "ITEM-1", itemName: "品目A", quantity: 1, unitPrice: 10000, taxCategoryCode: "TAX_10" }],
      }),
    );
    return fd;
  }

  async function registerId(): Promise<string> {
    const res = await register();
    expect(res.status).toBe(200);
    return ((await res.json()) as { id: string }).id;
  }

  it("POST /bulk-register(CSV取込)の応答は successMessageResponseSchema に合う", async () => {
    await db.insert(schema.items).values({ id: "ITEM-1", name: "品目A", baseUnitCode: "EA", createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });
    const header =
      "id,partnerId,orderId,recognitionDate,status,documentType,totalAmount,taxAmount,itemId,itemName,sourceOrderItemId,quantity,unitPrice,taxCategoryCode";
    const row = "SR-CSV-1,P-1,,2026-10-01,DRAFT,PURCHASE,1100,100,ITEM-1,品目A,,1,1000,TAX_10";
    const fd = new FormData();
    fd.append("file", new File([`${header}\n${row}\n`], "import.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: fd });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /:id(修正)の応答は purchaseRecognitionMutationResponseSchema に合う", async () => {
    const id = await registerId();
    const res = await call(`/${id}`, { method: "PUT", body: recognitionForm("テスト仕入(修正)") });
    expect(res.status).toBe(200);
    expect(v.safeParse(purchaseRecognitionMutationResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/submit-for-approval(承認機能 OFF で直接確定)の応答は successMessageResponseSchema に合う", async () => {
    const id = await registerId();
    const res = await call(`/${id}/submit-for-approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/request-deletion(未申請の下書きの直接削除)の応答は successMessageResponseSchema に合う", async () => {
    const id = await registerId();
    const res = await call(`/${id}/request-deletion`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id(削除)の応答は purchaseRecognitionMutationResponseSchema に合う", async () => {
    const id = await registerId();
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(purchaseRecognitionMutationResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("仕入の承認申請(承認 ON)の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /:id/submit-for-approval(承認 ON で承認を申請)の応答は successMessageResponseSchema に合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_approval_enabled: true }));
    await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
    await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", isActive: true, createdAt: now, updatedAt: now });
    await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
    await db.insert(schema.approvalFlows).values({ id: "flow-purchase_receipts", name: "flow-purchase_receipts", requestType: "purchase_receipts", minAmount: 0, maxAmount: 999999999, isActive: true });
    await db.insert(schema.approvalFlowSteps).values({ id: "flow-purchase_receipts-step-1", flowId: "flow-purchase_receipts", stepOrder: 1, approverRoleId: "approver_role" });
    const reg = await register();
    expect(reg.status).toBe(200);
    const { id } = (await reg.json()) as { id: string };
    const res = await call(`/${id}/submit-for-approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: "仕入の承認を申請しました" });
  });
});

describe("仕入の削除申請(承認 ON・承認済みの仕入)の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /:id/request-deletion(承認 ON で削除を申請)の応答は successMessageResponseSchema に合う", async () => {
    const reg = await register();
    expect(reg.status).toBe(200);
    const { id } = (await reg.json()) as { id: string };
    // 承認 OFF で承認済みにしてから、承認 ON で削除を申請する
    expect((await call(`/${id}/submit-for-approval`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(200);
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_approval_enabled: true }));
    await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
    await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", isActive: true, createdAt: now, updatedAt: now });
    await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
    await db.insert(schema.approvalFlows).values({ id: "flow-purchase_receipts", name: "flow-purchase_receipts", requestType: "purchase_receipts", minAmount: 0, maxAmount: 999999999, isActive: true });
    await db.insert(schema.approvalFlowSteps).values({ id: "flow-purchase_receipts-step-1", flowId: "flow-purchase_receipts", stepOrder: 1, approverRoleId: "approver_role" });
    const res = await call(`/${id}/request-deletion`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: "仕入の削除を申請しました" });
  });
});
