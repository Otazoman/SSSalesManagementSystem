import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import {
  workflowTaskApproveResponseSchema,
  workflowTaskBulkApproveResponseSchema,
  workflowTaskBulkRemandResponseSchema,
  myPendingResponseSchema,
  workflowHistoryItemSchema,
  workflowHistoryListResponseSchema,
  workflowRequestStatusResponseSchema,
  workflowEditPathResponseSchema,
} from "shared/workflow/workflow-tasks";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): ワークフロータスクの書き込み(承認・差戻し・一括・取下げ)の実際の応答が、
// shared の定義(valibot)に合うことを確かめる。ENABLE_RESPONSE_VALIDATION="true" で呼ぶ(describe-route.ts の検査も働く)。
// 承認・差戻しの service の形は変えず、HTTP の経路(index.ts のルーター)だけで呼ぶ。

vi.mock("../../../workflow-engine/notifier", () => ({
  sendWorkflowMail: vi.fn(async () => {}),
  notifyApprovalRequestSubmitted: vi.fn(async () => {}),
}));

import { workflowTasksRouter } from "./index";

const db = drizzle(env.DB, { schema });
const now = new Date();
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

async function seedUser(id: string, roleId?: string) {
  await db.insert(schema.users).values({
    id,
    employeeNumber: `EMP-${id}`,
    email: `${id}@example.com`,
    name: id,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  if (roleId) {
    await db.insert(schema.userRoles).values({ userId: id, roleId, departmentSurrogateId: null });
  }
}

async function sessionCookie(userId: string): Promise<string> {
  const token = await signSessionToken(
    {
      userId,
      employeeNumber: `EMP-${userId}`,
      name: userId,
      role: "user",
      deptName: "",
      companyName: "テスト会社",
      isAuditEnabled: true,
    },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

async function post(path: string, body: unknown, actorUserId: string | null) {
  const ctx = createExecutionContext();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (actorUserId) headers.Cookie = await sessionCookie(actorUserId);
  const res = await workflowTasksRouter.request(
    path,
    { method: "POST", headers, body: JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

beforeEach(async () => {
  await db.delete(schema.workflowLogs);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.units);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.users);

  for (const id of ["approver_role", "next_role", "admin"]) {
    await db.insert(schema.roles).values({ id, name: id, createdAt: now });
  }
  await seedUser("applicant-1");
  await seedUser("approver-1", "approver_role");
  await seedUser("admin-1", "admin");

  // 2段の承認(approver_role → next_role)と、1段の承認
  await db.insert(schema.approvalFlows).values([
    { id: "flow-two", name: "flow-two", requestType: "master_units", minAmount: 0, maxAmount: 999999999, isActive: true },
    { id: "flow-one", name: "flow-one", requestType: "master_units", minAmount: 0, maxAmount: 999999999, isActive: true },
  ]);
  await db.insert(schema.approvalFlowSteps).values([
    { id: "flow-two-step-1", flowId: "flow-two", stepOrder: 1, approverRoleId: "approver_role" },
    { id: "flow-two-step-2", flowId: "flow-two", stepOrder: 2, approverRoleId: "next_role" },
    { id: "flow-one-step-1", flowId: "flow-one", stepOrder: 1, approverRoleId: "approver_role" },
  ]);

  for (const code of ["PCS", "PCS2", "PCS3"]) {
    await db.insert(schema.units).values({
      code,
      name: code,
      status: "temporary",
      createdBy: "applicant-1",
      createdAt: now,
      updatedBy: "applicant-1",
      updatedAt: now,
    });
  }
  await db.insert(schema.masterApprovalRequests).values([
    { id: "req-1", targetType: "master_units", targetId: "PCS", requestType: "REGISTER", status: "PENDING", flowId: "flow-two", applicantId: "applicant-1", createdAt: now, updatedAt: now },
    { id: "req-2", targetType: "master_units", targetId: "PCS2", requestType: "REGISTER", status: "PENDING", flowId: "flow-one", applicantId: "applicant-1", createdAt: now, updatedAt: now },
    { id: "req-3", targetType: "master_units", targetId: "PCS3", requestType: "REGISTER", status: "PENDING", flowId: "flow-one", applicantId: "applicant-1", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.workflowLogs).values([
    { id: "log-1", targetType: "master_units", targetId: "PCS", approverRoleId: "approver_role", layer: 1, status: "PENDING", requestId: "req-1" },
    { id: "log-2", targetType: "master_units", targetId: "PCS2", approverRoleId: "approver_role", layer: 1, status: "PENDING", requestId: "req-2" },
    { id: "log-3", targetType: "master_units", targetId: "PCS3", approverRoleId: "approver_role", layer: 1, status: "PENDING", requestId: "req-3" },
  ]);
});

const approveBody = (logId: string, requestId: string) => ({ logId, requestId, userId: "approver-1" });

describe("ワークフロータスクの書き込みの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /approve(次の段に回る)の応答は workflowTaskApproveResponseSchema に合い、次の段のロール名が入る", async () => {
    const res = await post("/approve", approveBody("log-1", "req-1"), "approver-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(workflowTaskApproveResponseSchema, body).success).toBe(true);
    expect((body as { nextStepRoleName: string | null }).nextStepRoleName).toBe("next_role");
  });

  it("POST /approve(最終の段)の応答は workflowTaskApproveResponseSchema に合い、nextStepRoleName は null", async () => {
    const res = await post("/approve", approveBody("log-3", "req-3"), "approver-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(workflowTaskApproveResponseSchema, body).success).toBe(true);
    expect((body as { nextStepRoleName: string | null }).nextStepRoleName).toBeNull();
  });

  it("POST /remand の応答は successMessageResponseSchema に合う", async () => {
    const res = await post("/remand", approveBody("log-1", "req-1"), "approver-1");
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-approve(次の段に回る件)の応答は workflowTaskBulkApproveResponseSchema に合う", async () => {
    const res = await post("/bulk-approve", { logIds: ["log-1"], userId: "approver-1" }, "approver-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(workflowTaskBulkApproveResponseSchema, body).success).toBe(true);
    expect((body as { nextStepCount: number }).nextStepCount).toBe(1);
    expect((body as { nextStepRoles: unknown[] }).nextStepRoles.length).toBe(1);
  });

  it("POST /bulk-approve(最終の段で完了する件)の応答は workflowTaskBulkApproveResponseSchema に合う", async () => {
    const res = await post("/bulk-approve", { logIds: ["log-3"], userId: "approver-1" }, "approver-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(workflowTaskBulkApproveResponseSchema, body).success).toBe(true);
    expect((body as { completedCount: number }).completedCount).toBe(1);
  });

  it("POST /bulk-approve: 承認者でない件が混ざると success は false だが、応答の形は合う", async () => {
    await seedUser("stranger-1");
    const res = await post("/bulk-approve", { logIds: ["log-2"], userId: "stranger-1" }, "stranger-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(workflowTaskBulkApproveResponseSchema, body).success).toBe(true);
    expect((body as { success: boolean }).success).toBe(false);
  });

  it("POST /bulk-remand の応答は workflowTaskBulkRemandResponseSchema に合う", async () => {
    const res = await post("/bulk-remand", { logIds: ["log-2"], userId: "approver-1" }, "approver-1");
    expect(res.status).toBe(200);
    expect(v.safeParse(workflowTaskBulkRemandResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /cancel(申請者本人の取下げ)の応答は successMessageResponseSchema に合う", async () => {
    const res = await post("/cancel", { targetId: "PCS2", logId: "log-2", userId: "applicant-1" }, "applicant-1");
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
    const [row] = await db.select().from(schema.masterApprovalRequests).where(eq(schema.masterApprovalRequests.id, "req-2"));
    expect(row.status).toBe("CANCELED");
  });

  it("POST /approve: ログインしていなければ 401 を返し、承認しない(成功の形は検査しない)", async () => {
    const res = await post("/approve", approveBody("log-1", "req-1"), null);
    expect(res.status).toBe(401);
  });
});

async function get(path: string, actorUserId: string | null) {
  const ctx = createExecutionContext();
  const headers: Record<string, string> = {};
  if (actorUserId) headers.Cookie = await sessionCookie(actorUserId);
  const res = await workflowTasksRouter.request(path, { method: "GET", headers }, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("ワークフロータスクの読み取りの応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET /my-pending(page 未指定)は配列、(page 指定)は {data, pagination} で、どちらも合う", async () => {
    const list = await get("/my-pending?userId=approver-1", "approver-1");
    expect(list.status).toBe(200);
    const listBody = await list.json();
    expect(v.safeParse(myPendingResponseSchema, listBody).success).toBe(true);
    expect(Array.isArray(listBody)).toBe(true);

    const paged = await get("/my-pending?userId=approver-1&page=1&limit=2", "approver-1");
    expect(paged.status).toBe(200);
    const pagedBody = await paged.json();
    expect(v.safeParse(myPendingResponseSchema, pagedBody).success).toBe(true);
    expect((pagedBody as { data: unknown[] }).data.length).toBe(2);
  });

  it("GET /history は {data, pagination, isAdmin, counts} で、shared の定義に合う", async () => {
    const res = await get("/history?userId=approver-1&page=1&limit=10", "approver-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(workflowHistoryListResponseSchema, body).success).toBe(true);
  });

  it("GET /history/:logId/detail の応答は workflowHistoryItemSchema に合う", async () => {
    const res = await get("/history/log-1/detail", "approver-1");
    expect(res.status).toBe(200);
    expect(v.safeParse(workflowHistoryItemSchema, await res.json()).success).toBe(true);
  });

  it("GET /request-status/:targetId は申請がある時・無い時のどちらも合う", async () => {
    const found = await get("/request-status/PCS?targetType=master_units", "approver-1");
    expect(found.status).toBe(200);
    const foundBody = await found.json();
    expect(v.safeParse(workflowRequestStatusResponseSchema, foundBody).success).toBe(true);
    expect((foundBody as { hasRequest: boolean }).hasRequest).toBe(true);

    const none = await get("/request-status/NOPE?targetType=master_units", "approver-1");
    expect(none.status).toBe(200);
    const noneBody = await none.json();
    expect(v.safeParse(workflowRequestStatusResponseSchema, noneBody).success).toBe(true);
    expect(noneBody).toEqual({ hasRequest: false, status: null });
  });

  it("GET /edit-path/:targetId の応答は workflowEditPathResponseSchema に合う", async () => {
    const res = await get("/edit-path/PCS?targetType=master_units", "approver-1");
    expect(res.status).toBe(200);
    expect(v.safeParse(workflowEditPathResponseSchema, await res.json()).success).toBe(true);
  });
});
