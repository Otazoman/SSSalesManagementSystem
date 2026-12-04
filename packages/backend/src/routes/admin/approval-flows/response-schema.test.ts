import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { approvalFlowsRouter } from "./index";
import {
  approvalFlowListResponseSchema,
  previewApprovalRouteResponseSchema,
} from "shared/admin/approval-flows";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 承認フローの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date();

beforeEach(async () => {
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.users);
  await db.delete(schema.roles);
  await db.insert(schema.roles).values({ id: "manager", name: "マネージャー", createdAt: now });
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "u1@example.com",
    name: "申請者",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.userRoles).values({ userId: "user-001", roleId: "manager", departmentSurrogateId: null });
});

async function reqJson(path: string, method: string, body?: unknown) {
  return approvalFlowsRouter.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined },
    validatingEnv,
  );
}

describe("承認フローの応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / (配列・ステップ込み)は approvalFlowListResponseSchema に合う", async () => {
    const empty = await reqJson("/", "GET");
    expect(empty.status).toBe(200);
    expect(v.safeParse(approvalFlowListResponseSchema, await empty.json()).success).toBe(true);

    const created = await reqJson("/register", "POST", {
      name: "標準フロー",
      requestType: "master_partners",
      minAmount: 0,
      maxAmount: 100000,
      steps: [{ approverRoleId: "manager", stepName: "一次承認" }],
    });
    expect(created.status).toBe(200);

    const res = await reqJson("/", "GET");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(approvalFlowListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data,pagination})は approvalFlowListResponseSchema に合う", async () => {
    await reqJson("/register", "POST", {
      name: "標準フロー",
      requestType: "master_partners",
      maxAmount: 100000,
      steps: [{ approverRoleId: "manager" }],
    });
    const res = await reqJson("/?page=1&limit=10", "GET");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(approvalFlowListResponseSchema, body).success).toBe(true);
  });

  it("GET /preview-route は経路あり・なしの両方で previewApprovalRouteResponseSchema に合う", async () => {
    const none = await reqJson("/preview-route?userId=user-001&targetType=master_partners&amount=5000", "GET");
    expect(none.status).toBe(200);
    expect(v.safeParse(previewApprovalRouteResponseSchema, await none.json()).success).toBe(true);

    await reqJson("/register", "POST", {
      name: "標準フロー",
      requestType: "master_partners",
      maxAmount: 100000,
      steps: [{ approverRoleId: "manager" }],
    });
    const some = await reqJson("/preview-route?userId=user-001&targetType=master_partners&amount=5000", "GET");
    expect(some.status).toBe(200);
    const body = await some.json();
    expect(v.safeParse(previewApprovalRouteResponseSchema, body).success).toBe(true);
  });
});

describe("承認フローの登録・更新・無効化・削除・CSV取込の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  const flowBody = {
    name: "標準フロー",
    requestType: "master_partners",
    minAmount: 0,
    maxAmount: 100000,
    steps: [{ approverRoleId: "manager" }],
  };

  async function firstFlowId(): Promise<string> {
    const list = (await (await reqJson("/", "GET")).json()) as Array<{ id: string }>;
    return list[0].id;
  }

  it("POST /register の応答は successMessageResponseSchema に合う", async () => {
    const res = await reqJson("/register", "POST", flowBody);
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /:id の応答は successMessageResponseSchema に合う", async () => {
    await reqJson("/register", "POST", flowBody);
    const id = await firstFlowId();
    const res = await reqJson(`/${id}`, "PUT", { ...flowBody, name: "変更後フロー" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend の応答は successMessageResponseSchema に合う", async () => {
    await reqJson("/register", "POST", flowBody);
    const id = await firstFlowId();
    const res = await reqJson(`/${id}/suspend`, "POST");
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id/purge(無効化済みのフローを消去)の応答は successMessageResponseSchema に合う", async () => {
    await reqJson("/register", "POST", flowBody);
    const id = await firstFlowId();
    await reqJson(`/${id}/suspend`, "POST");
    const res = await reqJson(`/${id}/purge`, "DELETE");
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register の応答は successMessageResponseSchema に合う", async () => {
    const csv = [
      "name,requestType,minAmount,maxAmount,isActive,matchField,matchValue,approverRoleId,targetDepartmentId,stepName,stepMemo",
      "フローA,master_partners,0,100000,1,,,manager,,ステップ1,",
    ].join("\n");
    const formData = new FormData();
    formData.set("file", new File([csv], "flows.csv", { type: "text/csv" }));
    const res = await approvalFlowsRouter.request(
      "/bulk-register",
      { method: "POST", body: formData },
      validatingEnv,
    );
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
