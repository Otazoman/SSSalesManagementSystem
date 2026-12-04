import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import * as v from "valibot";
import { progressRouter as progressRouterBase } from "./index";
import {
  progressListResponseSchema,
  progressSuccessResponseSchema,
  stageOwnersCsvImportResponseSchema,
  stageOwnersListResponseSchema,
} from "shared/progress/progress";
import { asUserWithScreenPermissions, OTHER_SCREEN_RESOURCES } from "../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 進捗確認の書き込み API の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const progressRouter = asUserWithScreenPermissions(progressRouterBase, OTHER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-01T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.progressCaseAssignments);
  await db.delete(schema.progressStageOwners);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "emp001@example.com",
    name: "営業太郎",
    createdAt: now,
    updatedAt: now,
  });
});

async function send(path: string, method: string, body: unknown) {
  const ctx = createExecutionContext();
  const res = await progressRouter.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("進捗確認の書き込みの応答が shared の定義に合う(検査フラグ on)", () => {
  it("PUT /stage-owners の応答は progressSuccessResponseSchema に合う", async () => {
    const res = await send("/stage-owners", "PUT", {
      owners: [{ stageKey: "billing", assigneeType: "USER", assigneeRef: "EMP001" }],
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(progressSuccessResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT /case-assignment(解除)の応答は progressSuccessResponseSchema に合う", async () => {
    const res = await send("/case-assignment", "PUT", {
      rootKind: "sales_order",
      rootId: "SO-1",
      stageKey: "billing",
      employeeNumber: null,
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(progressSuccessResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /stage-owners/bulk-register(CSV取込)の成功の応答は stageOwnersCsvImportResponseSchema に合う", async () => {
    const csv = [
      "stageKey,stageLabel,assigneeType,assigneeRef,assigneeName",
      '"sales_order","受注","USER","EMP001",""',
      '"quote","見積","",""',
    ].join("\r\n");
    const form = new FormData();
    form.append("file", new File([csv], "owners.csv", { type: "text/csv" }));
    const res = await progressRouter.request("/stage-owners/bulk-register", { method: "POST", body: form }, validatingEnv, createExecutionContext());
    expect(res.status).toBe(200);
    expect(v.safeParse(stageOwnersCsvImportResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /stage-owners/bulk-register: CSV が添付されていなければ 400 を返す(成功の形は検査しない)", async () => {
    const res = await progressRouter.request("/stage-owners/bulk-register", { method: "POST", body: new FormData() }, validatingEnv, createExecutionContext());
    expect(res.status).toBe(400);
  });
});

describe("進捗確認の一覧・既定担当の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET /stage-owners の応答は stageOwnersListResponseSchema に合う(設定済みの工程あり)", async () => {
    await send("/stage-owners", "PUT", {
      owners: [{ stageKey: "billing", assigneeType: "USER", assigneeRef: "EMP001" }],
    });
    const res = await progressRouter.request("/stage-owners", {}, validatingEnv, createExecutionContext());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(stageOwnersListResponseSchema, body).success).toBe(true);
    expect((body as unknown[]).length).toBe(1);
  });

  it("GET / の応答は progressListResponseSchema に合う(案件あり・state=all と既定の進行中)", async () => {
    // 案件(受注1件)を1件入れて、行の形(工程・担当・次工程など)も検査する
    await db.delete(schema.salesOrders);
    await db.delete(schema.partners);
    await db.insert(schema.partners).values({
      id: "PARTNER-1",
      name: "取引先A",
      type: "CUSTOMER",
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });
    await db.insert(schema.salesOrders).values({
      id: "SO-1",
      partnerId: "PARTNER-1",
      orderDate: now,
      status: "DRAFT",
      totalAmount: 0,
      taxAmount: 0,
      createdBy: "EMP001",
      createdAt: now,
      updatedBy: "EMP001",
      updatedAt: now,
    });

    for (const path of ["/?state=all&pageSize=10", "/"]) {
      const res = await progressRouter.request(path, {}, validatingEnv, createExecutionContext());
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(v.safeParse(progressListResponseSchema, body).success).toBe(true);
      expect((body as { items: unknown[] }).items.length).toBe(1);
    }
  });
});
