import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { count, eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { purchaseRequisitionsRouter as purchaseRequisitionsRouterBase } from "./index";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// 購買申請の下書きの保存(登録・修正)でも取引先(partnerId)は必須。画面は未選択だと保存させないが、
// API を直接呼ぶと空の取引先で下書きを保存できていた。入力チェックの段階で 400 と日本語の文言を返し、
// 何も書き込まない(修正なら元の値のまま)ことを確かめる。
const PARTNER_REQUIRED_MESSAGE = "仕入先をマスタから選択してください";

const router = asUserWithScreenPermissions(purchaseRequisitionsRouterBase, PURCHASE_SCREEN_RESOURCES);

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
  await db.insert(schema.partners).values({
    id: "P-1",
    name: "仕入先P-1",
    type: "SUPPLIER",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
});

function formWithRequisition(payload: unknown) {
  const formData = new FormData();
  formData.append("requisitionData", JSON.stringify(payload));
  return formData;
}

async function callRegister(payload: unknown) {
  const ctx = createExecutionContext();
  const res = await router.request(
    "/register",
    { method: "POST", body: formWithRequisition(payload) },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function callUpdate(id: string, payload: unknown) {
  const ctx = createExecutionContext();
  const res = await router.request(
    `/${id}`,
    { method: "PUT", body: formWithRequisition(payload) },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

// 取引先以外は正しい入力(下書き)
const baseDraft = {
  title: "テスト購買申請",
  departmentSurrogateId: "dept-a",
  requestType: "ONE_TIME",
  items: [],
};

// 空の取引先の入力。キーなし・空文字・空白のみ・null は 400 になる
const EMPTY_PARTNER_CASES: Array<[string, Record<string, unknown>]> = [
  ["未指定(キーなし)", {}],
  ["空文字", { partnerId: "" }],
  ["空白のみ", { partnerId: "   " }],
  ["null", { partnerId: null }],
];

// 修正の対象の下書き(取引先 P-1 で保存済み)
async function seedDraft(id: string) {
  const now = new Date();
  await db.insert(schema.purchaseRequests).values({
    id,
    partnerId: "P-1",
    title: "修正前の購買申請",
    departmentSurrogateId: "dept-a",
    applicantId: "user-001",
    requestType: "ONE_TIME",
    status: "DRAFT",
    totalAmount: 0,
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
}

describe("購買申請の登録(下書きの保存): 取引先が未指定・空欄なら 400(書き込まない)", () => {
  for (const [label, partial] of EMPTY_PARTNER_CASES) {
    it(`取引先が${label}なら 400 で、購買申請は作られない`, async () => {
      const res = await callRegister({ ...baseDraft, ...partial });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      const [row] = await db.select({ n: count() }).from(schema.purchaseRequests);
      expect(row.n).toBe(0);
    });
  }

  it("取引先があれば登録でき、前後の空白は除かれて保存される", async () => {
    const res = await callRegister({ ...baseDraft, partnerId: "  P-1  " });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    const [row] = await db
      .select({ partnerId: schema.purchaseRequests.partnerId, status: schema.purchaseRequests.status })
      .from(schema.purchaseRequests)
      .where(eq(schema.purchaseRequests.id, body.id));
    expect(row.partnerId).toBe("P-1");
    expect(row.status).toBe("DRAFT");
  });
});

describe("購買申請の修正(下書きの保存): 取引先が未指定・空欄なら 400(元の値のまま)", () => {
  for (const [label, partial] of EMPTY_PARTNER_CASES) {
    it(`取引先が${label}なら 400 で、取引先は変わらない`, async () => {
      await seedDraft("PR-PARTNER-1");
      const res = await callUpdate("PR-PARTNER-1", { ...baseDraft, title: "変更後", ...partial });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      const [row] = await db
        .select({ partnerId: schema.purchaseRequests.partnerId, title: schema.purchaseRequests.title })
        .from(schema.purchaseRequests)
        .where(eq(schema.purchaseRequests.id, "PR-PARTNER-1"));
      expect(row.partnerId).toBe("P-1");
      expect(row.title).toBe("修正前の購買申請");
    });
  }

  it("取引先があれば修正でき、取引先が更新される", async () => {
    await db.insert(schema.partners).values({
      id: "P-2",
      name: "仕入先P-2",
      type: "SUPPLIER",
      createdBy: "user-001",
      createdAt: new Date(),
      updatedBy: "user-001",
      updatedAt: new Date(),
    });
    await seedDraft("PR-PARTNER-2");
    const res = await callUpdate("PR-PARTNER-2", { ...baseDraft, title: "変更後", partnerId: "P-2" });
    expect(res.status).toBe(200);
    const [row] = await db
      .select({ partnerId: schema.purchaseRequests.partnerId, title: schema.purchaseRequests.title })
      .from(schema.purchaseRequests)
      .where(eq(schema.purchaseRequests.id, "PR-PARTNER-2"));
    expect(row.partnerId).toBe("P-2");
    expect(row.title).toBe("変更後");
  });
});
