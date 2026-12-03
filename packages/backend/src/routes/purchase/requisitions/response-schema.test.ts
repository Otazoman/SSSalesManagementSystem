import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { purchaseRequisitionsRouter as purchaseRequisitionsRouterBase } from "./index";
import {
  purchaseRequisitionListResponseSchema,
  purchaseRequisitionDetailSchema,
  registerPurchaseRequisitionResponseSchema,
} from "shared/purchase/requisitions";
import * as v from "valibot";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// 段階D(documents): 購買申請の実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const router = asUserWithScreenPermissions(purchaseRequisitionsRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.purchaseRequestAttachments);
  await db.delete(schema.purchaseRequestItems);
  await db.delete(schema.purchaseRequests);
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.departments);
  await db.delete(schema.users);
  await db.delete(schema.items);
  await db.delete(schema.accounts);
  await db.delete(schema.units);
  await db.delete(schema.partners);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  const now = new Date();
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.departments).values({
    surrogateId: "dept-a",
    id: "D001",
    name: "資材部",
    validFrom: now,
    createdBy: "system",
    createdAt: now,
    updatedBy: "system",
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await router.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function registerOne() {
  const formData = new FormData();
  formData.append(
    "requisitionData",
    JSON.stringify({
      title: "事務用品購入",
      departmentSurrogateId: "dept-a",
      items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, estimatedUnitPrice: 500 }],
      attachments: [{ fileName: "見積書", storageType: "GOOGLE_DRIVE", externalUrl: "https://example.com/quote" }],
    }),
  );
  const res = await call("/register", { method: "POST", body: formData });
  expect(res.status).toBe(200);
  return (await res.json()) as { id: string };
}

describe("購買申請の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerPurchaseRequisitionResponseSchema に合う", async () => {
    const body = await registerOne();
    expect(body.id).toBeTruthy();
  });

  it("GET / (配列)の応答は purchaseRequisitionListResponseSchema に合う(空・1件あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(purchaseRequisitionListResponseSchema, await empty.json()).success).toBe(true);

    await registerOne();
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(purchaseRequisitionListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は purchaseRequisitionListResponseSchema に合う", async () => {
    await registerOne();
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(purchaseRequisitionListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id の応答(明細・添付込み)は purchaseRequisitionDetailSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(1);
    expect(body.attachments).toHaveLength(1);
    expect(v.safeParse(purchaseRequisitionDetailSchema, body).success).toBe(true);
  });
});

// 段階D: 購買申請の書き込み API(CSV取込・修正・削除・承認申請・削除申請)の応答を、検査フラグ on で確かめる
describe("購買申請の書き込みの応答が shared の定義に合う(検査フラグ on)", () => {
  async function seedPartner() {
    await db.insert(schema.partners).values({
      id: "PARTNER-1",
      name: "仕入先PARTNER-1",
      type: "SUPPLIER",
      createdBy: "system",
      createdAt: new Date(),
      updatedBy: "system",
      updatedAt: new Date(),
    });
  }

  function formWithRequisition(payload: unknown) {
    const formData = new FormData();
    formData.append("requisitionData", JSON.stringify(payload));
    return formData;
  }

  it("POST /bulk-register(CSV取込)の応答は successMessageResponseSchema に合う", async () => {
    await db.insert(schema.units).values({ code: "PCS", name: "PCS", createdBy: "system", createdAt: new Date(), updatedBy: "system", updatedAt: new Date() });
    await db.insert(schema.accounts).values({ code: "ACC-1", name: "科目ACC-1", createdBy: "system", createdAt: new Date(), updatedBy: "system", updatedAt: new Date() });
    await db.insert(schema.items).values({ id: "ITEM-1", name: "品目ITEM-1", baseUnitCode: "PCS", createdBy: "system", createdAt: new Date(), updatedBy: "system", updatedAt: new Date() });
    const csvText = [
      "id,title,departmentSurrogateId,applicantId,requestType,status,totalAmount,memo,itemId,quantity,estimatedUnitPrice,accountCode,itemMemo",
      "PR-CSV-IMPORT-1,インポート確認,dept-a,user-001,ONE_TIME,DRAFT,3000,,ITEM-1,3,1000,ACC-1,",
      "",
    ].join("\n");
    const formData = new FormData();
    formData.append("file", new File([csvText], "purchase_requisitions.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: formData });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /:id(修正)の応答は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`, {
      method: "PUT",
      body: formWithRequisition({
        title: "事務用品購入(修正)",
        departmentSurrogateId: "dept-a",
        items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 5, estimatedUnitPrice: 500 }],
      }),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/submit-for-approval(承認機能 OFF で直接確定)の応答は successMessageResponseSchema に合う", async () => {
    await seedPartner();
    const res0 = await call("/register", {
      method: "POST",
      body: formWithRequisition({
        title: "仕入先つき購買申請",
        departmentSurrogateId: "dept-a",
        partnerId: "PARTNER-1",
        partnerInputType: "MASTER",
        items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, estimatedUnitPrice: 500 }],
      }),
    });
    expect(res0.status).toBe(200);
    const { id } = (await res0.json()) as { id: string };
    const res = await call(`/${id}/submit-for-approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/request-deletion(下書きの直接削除)の応答は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}/request-deletion`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id(削除)の応答は successMessageResponseSchema に合う", async () => {
    const { id } = await registerOne();
    const res = await call(`/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("購買申請の承認申請(承認 ON)の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /:id/submit-for-approval(承認 ON で承認を申請)の応答は successMessageResponseSchema に合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_requisition_approval_enabled: true }));
    await db.insert(schema.partners).values({ id: "PARTNER-1", name: "仕入先PARTNER-1", type: "SUPPLIER", createdBy: "system", createdAt: new Date(), updatedBy: "system", updatedAt: new Date() });
    await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: new Date() });
    await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", isActive: true, createdAt: new Date(), updatedAt: new Date() });
    await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
    await db.insert(schema.approvalFlows).values({ id: "flow-purchase_requisitions", name: "flow-purchase_requisitions", requestType: "purchase_requisitions", minAmount: 0, maxAmount: 999999999, isActive: true });
    await db.insert(schema.approvalFlowSteps).values({ id: "flow-purchase_requisitions-step-1", flowId: "flow-purchase_requisitions", stepOrder: 1, approverRoleId: "approver_role" });
    const formData = new FormData();
    formData.append(
      "requisitionData",
      JSON.stringify({
        title: "仕入先つき購買申請",
        departmentSurrogateId: "dept-a",
        partnerId: "PARTNER-1",
        partnerInputType: "MASTER",
        items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, estimatedUnitPrice: 500 }],
      }),
    );
    const reg = await call("/register", { method: "POST", body: formData });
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
    expect(body).toMatchObject({ message: "購買申請の承認を申請しました" });
  });
});

describe("購買申請の削除申請(承認 ON・承認済みの申請)の応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /:id/request-deletion(承認 ON で削除を申請)の応答は successMessageResponseSchema に合う", async () => {
    await db.insert(schema.partners).values({ id: "PARTNER-1", name: "仕入先PARTNER-1", type: "SUPPLIER", createdBy: "system", createdAt: new Date(), updatedBy: "system", updatedAt: new Date() });
    const formData = new FormData();
    formData.append(
      "requisitionData",
      JSON.stringify({
        title: "承認済みの購買申請",
        departmentSurrogateId: "dept-a",
        partnerId: "PARTNER-1",
        partnerInputType: "MASTER",
        items: [{ itemId: "ITEM-1", itemName: "コピー用紙", quantity: 2, estimatedUnitPrice: 500 }],
      }),
    );
    const reg = await call("/register", { method: "POST", body: formData });
    expect(reg.status).toBe(200);
    const { id } = (await reg.json()) as { id: string };
    // 承認 OFF で承認済みにしてから、承認 ON で削除を申請する
    expect((await call(`/${id}/submit-for-approval`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(200);
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_purchase_requisition_approval_enabled: true }));
    await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: new Date() });
    await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", isActive: true, createdAt: new Date(), updatedAt: new Date() });
    await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
    await db.insert(schema.approvalFlows).values({ id: "flow-purchase_requisitions", name: "flow-purchase_requisitions", requestType: "purchase_requisitions", minAmount: 0, maxAmount: 999999999, isActive: true });
    await db.insert(schema.approvalFlowSteps).values({ id: "flow-purchase_requisitions-step-1", flowId: "flow-purchase_requisitions", stepOrder: 1, approverRoleId: "approver_role" });
    const res = await call(`/${id}/request-deletion`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(successMessageResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ message: "購買申請の削除を申請しました" });
  });
});
