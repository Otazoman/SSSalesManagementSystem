import { describe, it, expect, beforeEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { signSessionToken } from "../../../platform/auth/session-token";
import type { Env } from "../../../types/env";

// 一括差戻しで、コメントが空(null・空文字)の時の既定の文言は、単体の差戻し(remandTask)と同じ「差戻し」にする。
// 空白のみのコメントは、単体と同じくそのまま残す(comment || "差戻し" と同じ式)。
// 以前は「一括差戻し」になっていた(workflow-tasks-bulk.service.ts の bulkRemand)。

vi.mock("../../../workflow-engine/notifier", () => ({
  sendWorkflowMail: vi.fn(async () => {}),
}));

import { WorkflowTasksBulkService } from "./workflow-tasks-bulk.service";
import { sendWorkflowMail } from "../../../workflow-engine/notifier";
import { createRequestScope } from "../../../platform/http/request-scope";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { createDb } from "../../../platform/db/create-db";

const db = drizzle(env.DB, { schema });
const now = new Date();
const mockedSendWorkflowMail = vi.mocked(sendWorkflowMail);

function buildTestApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.post("/bulk-approve", async (c) => {
    const body = await c.req.json();
    const result = await new WorkflowTasksBulkService(
      createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))),
    ).bulkApprove(db, body);
    return c.json(result);
  });
  app.post("/bulk-remand", async (c) => {
    const body = await c.req.json();
    const result = await new WorkflowTasksBulkService(
      createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))),
    ).bulkRemand(db, body);
    return c.json(result);
  });
  return app;
}

async function buildSessionCookieHeader(userId: string): Promise<string> {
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

async function callBulk(
  path: "/bulk-approve" | "/bulk-remand",
  params: { logIds: string[]; userId: string; comment?: string | null },
) {
  const app = buildTestApp();
  const ctx = createExecutionContext();
  const res = await app.request(
    path,
    {
      method: "POST",
      headers: {
        Cookie: await buildSessionCookieHeader("approver-1"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(params),
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

function callBulkRemand(params: { logIds: string[]; userId: string; comment?: string | null }) {
  return callBulk("/bulk-remand", params);
}

function callBulkApprove(params: { logIds: string[]; userId: string; comment?: string | null }) {
  return callBulk("/bulk-approve", params);
}

// 送ったメールのうち、本文に指定の文字列を含むものの本文を返す
function sentMailTexts(): string[] {
  return mockedSendWorkflowMail.mock.calls.map((c) => (c[0] as { text: string }).text);
}

async function seedPendingRemandTarget() {
  await db.insert(schema.users).values([
    { id: "applicant-1", employeeNumber: "EMP-applicant-1", email: "applicant-1@example.com", name: "applicant-1", isActive: true, createdAt: now, updatedAt: now },
    { id: "approver-1", employeeNumber: "EMP-approver-1", email: "approver-1@example.com", name: "approver-1", isActive: true, createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.roles).values({ id: "role1", name: "role1", createdAt: now });
  await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "role1", departmentSurrogateId: null });
  await db.insert(schema.partners).values({
    id: "partner-1",
    name: "テスト取引先",
    createdBy: "applicant-1",
    createdAt: now,
    updatedBy: "applicant-1",
    updatedAt: now,
  });
  await db.insert(schema.masterApprovalRequests).values({
    id: "req-1",
    targetType: "master_partners",
    targetId: "partner-1",
    requestType: "REGISTER",
    status: "PENDING",
    applicantId: "applicant-1",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.workflowLogs).values({
    id: "log-1",
    targetType: "master_partners",
    targetId: "partner-1",
    approverRoleId: "role1",
    layer: 1,
    status: "PENDING",
    requestId: "req-1",
  });
}

beforeEach(async () => {
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.partners);
  await db.delete(schema.roles);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.delete("config");
  mockedSendWorkflowMail.mockClear();
  await seedPendingRemandTarget();
});

describe("一括差戻し: コメントが空の時の既定の文言は単体と同じ「差戻し」", () => {
  for (const [label, value] of [
    ["null", null],
    ["空文字", ""],
  ] as const) {
    it(`コメントが${label}なら、差戻しのログのコメントは「差戻し」になる`, async () => {
      const res = await callBulkRemand({ logIds: ["log-1"], userId: "approver-1", comment: value });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(true);

      const [log] = await db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.id, "log-1"));
      expect(log.status).toBe("REMANDED");
      expect(log.comment).toBe("差戻し");
    });
  }

  it("コメントが空白のみなら、単体の差戻しと同じく、そのまま残る", async () => {
    const res = await callBulkRemand({ logIds: ["log-1"], userId: "approver-1", comment: "   " });
    expect(res.status).toBe(200);

    const [log] = await db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.id, "log-1"));
    expect(log.comment).toBe("   ");
  });

  it("コメントを入力したら、その文言がそのまま残る(既定の文言にしない)", async () => {
    const res = await callBulkRemand({ logIds: ["log-1"], userId: "approver-1", comment: "まとめて差戻し" });
    expect(res.status).toBe(200);

    const [log] = await db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.id, "log-1"));
    expect(log.comment).toBe("まとめて差戻し");
  });
});

// 単体の差戻し(remandTask)と同じく、差戻しメールの本文は入力のコメント(空なら「なし」)にする
describe("一括差戻し: 申請者への差戻しメールの本文は単体と同じ(空なら「なし」)", () => {
  it("コメントが空なら、本文の差戻しコメントは「なし」になる", async () => {
    const res = await callBulkRemand({ logIds: ["log-1"], userId: "approver-1", comment: "" });
    expect(res.status).toBe(200);

    const texts = sentMailTexts();
    expect(texts.some((t) => t.includes("■ 差戻しコメント:\nなし"))).toBe(true);
    expect(texts.some((t) => t.includes("■ 差戻しコメント:\n差戻し"))).toBe(false);
  });

  it("コメントを入力したら、本文にその文言が出る", async () => {
    const res = await callBulkRemand({ logIds: ["log-1"], userId: "approver-1", comment: "まとめて差戻し" });
    expect(res.status).toBe(200);

    expect(sentMailTexts().some((t) => t.includes("■ 差戻しコメント:\nまとめて差戻し"))).toBe(true);
  });
});

// 単体の承認(approveTask)と同じく、空のコメントは null で保存し、メール本文は「なし」にする(既定の文言「一括承認」は使わない)
describe("一括承認: コメントが空の時は単体と同じ(保存は null、メール本文は「なし」)", () => {
  beforeEach(async () => {
    await db.insert(schema.approvalFlows).values({
      id: "flow-1",
      name: "flow-1",
      requestType: "master_partners",
      minAmount: 0,
      maxAmount: 999999999,
      isActive: true,
    });
    await db.insert(schema.approvalFlowSteps).values({
      id: "flow-1-step-1",
      flowId: "flow-1",
      stepOrder: 1,
      approverRoleId: "role1",
    });
  });

  for (const [label, value] of [
    ["null", null],
    ["空文字", ""],
  ] as const) {
    it(`コメントが${label}なら、承認のログのコメントは null になり、申請者へのメール本文は「なし」になる`, async () => {
      const res = await callBulkApprove({ logIds: ["log-1"], userId: "approver-1", comment: value });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { success: boolean };
      expect(body.success).toBe(true);

      const [log] = await db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.id, "log-1"));
      expect(log.status).toBe("APPROVED");
      expect(log.comment).toBeNull();

      const texts = sentMailTexts();
      expect(texts.some((t) => t.includes("■ 処理コメント:\nなし"))).toBe(true);
      expect(texts.some((t) => t.includes("一括承認"))).toBe(false);
    });
  }

  it("コメントを入力したら、そのログのコメントとメール本文にその文言が出る", async () => {
    const res = await callBulkApprove({ logIds: ["log-1"], userId: "approver-1", comment: "確認しました" });
    expect(res.status).toBe(200);

    const [log] = await db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.id, "log-1"));
    expect(log.comment).toBe("確認しました");
    expect(sentMailTexts().some((t) => t.includes("■ 処理コメント:\n確認しました"))).toBe(true);
  });
});
