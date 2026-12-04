import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { count } from "drizzle-orm";
import * as schema from "../../db/schema";
import { approvalsRouter } from "../workflow/approvals/index";
import { grantScreenPermissionsToRole, PURCHASE_SCREEN_RESOURCES } from "../../../test/support/screen-permission";
import { signSessionToken } from "../../platform/auth/session-token";

// 変更申請(承認済みの発注・仕入の編集申請)でも取引先は必須。空の取引先で申請すると、
// 承認時の反映で不正な値の書き込みになるため、申請の段階で 400 と日本語の文言を返し、
// 申請(masterApprovalRequests)を作らないことを確かめる。キーが無い header は「取引先を変えない」扱いで通す。
const PARTNER_REQUIRED_MESSAGE = "取引先を選択してください";

const db = drizzle(env.DB, { schema });
const now = new Date();

async function buildSessionCookieHeader(userId: string): Promise<string> {
  await grantScreenPermissionsToRole("user", PURCHASE_SCREEN_RESOURCES);
  const token = await signSessionToken(
    {
      userId,
      employeeNumber: userId,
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

async function callRequestUpdate(body: Record<string, unknown>) {
  const ctx = createExecutionContext();
  const res = await approvalsRouter.request(
    "/request-update",
    {
      method: "POST",
      headers: {
        Cookie: await buildSessionCookieHeader("applicant-1"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function countRequests(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(schema.masterApprovalRequests);
  return row.n;
}

async function seedApprovalFlow(targetType: string) {
  await db.insert(schema.approvalFlows).values({
    id: `flow-${targetType}`,
    name: `flow-${targetType}`,
    requestType: targetType,
    minAmount: 0,
    maxAmount: 999999999,
    isActive: true,
  });
  await db.insert(schema.approvalFlowSteps).values({
    id: `flow-${targetType}-step-1`,
    flowId: `flow-${targetType}`,
    stepOrder: 1,
    approverRoleId: "approver_role",
  });
}

// 空の取引先の値(null・空文字・空白のみ)。いずれも 400 になる
const EMPTY_PARTNER_VALUES: Array<[string, unknown]> = [
  ["null", null],
  ["空文字", ""],
  ["空白のみ", "   "],
];

beforeEach(async () => {
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.partners);
  await db.delete(schema.roles);
  await db.delete(schema.users);

  await db.insert(schema.users).values({
    id: "applicant-1",
    employeeNumber: "applicant-1",
    email: "applicant-1@example.com",
    name: "applicant-1",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({
    id: "partner-1",
    name: "取引先partner-1",
    createdBy: "applicant-1",
    createdAt: now,
    updatedBy: "applicant-1",
    updatedAt: now,
  });
  await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
});

describe("発注の変更申請(purchase_orders UPDATE): 取引先が空なら 400 で申請を作らない", () => {
  beforeEach(async () => {
    await db.insert(schema.orders).values({
      id: "PO-1",
      title: "発注PO-1",
      partnerId: "partner-1",
      orderDate: now,
      status: "APPROVED",
      totalAmount: 10000,
      taxAmount: 1000,
      createdBy: "applicant-1",
      createdAt: now,
      updatedBy: "applicant-1",
      updatedAt: now,
    });
    await seedApprovalFlow("purchase_orders");
  });

  for (const [label, value] of EMPTY_PARTNER_VALUES) {
    it(`取引先が${label}なら 400 で、申請は作られない`, async () => {
      const res = await callRequestUpdate({
        targetType: "purchase_orders",
        targetId: "PO-1",
        requestType: "UPDATE",
        payload: { header: { title: "変更", partnerId: value, orderDate: "2026-12-04" }, items: [] },
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      expect(await countRequests()).toBe(0);
    });
  }

  it("取引先のキーが無い header(取引先を変えない部分更新)は申請でき、400にならない", async () => {
    const res = await callRequestUpdate({
      targetType: "purchase_orders",
      targetId: "PO-1",
      requestType: "UPDATE",
      payload: { header: { title: "変更", orderDate: "2026-12-04" }, items: [] },
    });
    expect(res.status).toBe(200);
    expect(await countRequests()).toBe(1);
  });

  it("有効な取引先を指定した変更申請は従来どおり申請できる", async () => {
    const res = await callRequestUpdate({
      targetType: "purchase_orders",
      targetId: "PO-1",
      requestType: "UPDATE",
      payload: { header: { title: "変更", partnerId: "partner-1", orderDate: "2026-12-04" }, items: [] },
    });
    expect(res.status).toBe(200);
    expect(await countRequests()).toBe(1);
  });
});

describe("仕入の変更申請(purchase_recognitions UPDATE): 取引先が空なら 400 で申請を作らない", () => {
  beforeEach(async () => {
    await db.insert(schema.purchaseRecognitions).values({
      id: "PR-1",
      title: "仕入PR-1",
      partnerId: "partner-1",
      recognitionDate: now,
      status: "APPROVED",
      documentType: "PURCHASE",
      totalAmount: 10000,
      taxAmount: 1000,
      paymentStatus: "UNPAID",
      createdBy: "applicant-1",
      createdAt: now,
      updatedBy: "applicant-1",
      updatedAt: now,
    });
    // 仕入の承認フローは申請種別が RESOURCE_KEY の "purchase_receipts" で引かれる(targetType は "purchase_recognitions")
    await seedApprovalFlow("purchase_receipts");
  });

  for (const [label, value] of EMPTY_PARTNER_VALUES) {
    it(`取引先が${label}なら 400 で、申請は作られない`, async () => {
      const res = await callRequestUpdate({
        targetType: "purchase_recognitions",
        targetId: "PR-1",
        requestType: "UPDATE",
        payload: { header: { title: "変更", partnerId: value, recognitionDate: "2026-12-04" }, items: [] },
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toBe(PARTNER_REQUIRED_MESSAGE);
      expect(await countRequests()).toBe(0);
    });
  }

  it("取引先のキーが無い header(取引先を変えない部分更新)は申請でき、400にならない", async () => {
    const res = await callRequestUpdate({
      targetType: "purchase_recognitions",
      targetId: "PR-1",
      requestType: "UPDATE",
      payload: { header: { title: "変更", recognitionDate: "2026-12-04" }, items: [] },
    });
    expect(res.status).toBe(200);
    expect(await countRequests()).toBe(1);
  });

  it("有効な取引先を指定した変更申請は従来どおり申請できる", async () => {
    const res = await callRequestUpdate({
      targetType: "purchase_recognitions",
      targetId: "PR-1",
      requestType: "UPDATE",
      payload: { header: { title: "変更", partnerId: "partner-1", recognitionDate: "2026-12-04" }, items: [] },
    });
    expect(res.status).toBe(200);
    expect(await countRequests()).toBe(1);
  });
});
